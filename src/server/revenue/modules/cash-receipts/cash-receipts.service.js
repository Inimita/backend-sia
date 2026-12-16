/**
 * Business Service — Modul Penerimaan Kas (Cicilan & Multi-Invoice) (Sesi 5)
 *
 * Menegakkan:
 * 1. `SUM(allocations[].amount) === totalAmount > 0` berbasis `BigInt` (`400 INVALID_ALLOCATION_SUM`).
 * 2. Kepemilikan invoice terhadap customer (`400 INVOICE_CUSTOMER_MISMATCH`) dan status invoice
 *    terbuka (`ISSUED` / `UNPAID`, `PARTIALLY_PAID`, `OVERDUE`) -> selain itu `409 INVALID_INVOICE_STATUS`.
 * 3. Anti-overpayment (`alloc.amount <= invoice.remainingBalance`, selain itu `400 OVERPAYMENT_NOT_ALLOWED`).
 * 4. Anti-duplikasi `bankReferenceNumber` (`409 DUPLICATE_BANK_REFERENCE`).
 * 5. Pembaruan status Invoice (`PARTIALLY_PAID` / `PAID`), buku pembantu AR (`PAYMENT`), serta
 *    penurunan otomatis `activeExposure` pelanggan via `credit-exposure.js`.
 */

import { randomBytes } from "node:crypto";
import { syncCashReceiptToCoreTransaction } from "../../adapters/core-transaction.adapter.js";
import { appendAuditLog } from "../../core-bridge/audit.bridge.js";
import {
  fromMinorBigIntToSafeInt,
  numericStringToMinorBigInt,
  toMinorBigInt,
} from "../../core-bridge/money.bridge.js";
import { getJakartaToday, isValidBusinessDate } from "../../lib/dates.js";
import {
  badRequestError,
  conflictError,
  notFoundError,
} from "../../lib/errors.js";
import { decodeCursor, sliceCursorPage } from "../../lib/pagination.js";
import {
  validateBigIntPathParam,
  validateWithSchema,
} from "../../lib/validation.js";
import { computeSingleCustomerExposure } from "../customers/credit-exposure.js";
import { mapCashReceiptToDto } from "./cash-receipts.mapper.js";
import {
  createCashReceiptAtomicTx,
  findCashReceiptById,
  findCashReceiptsPage,
  findCashReceiptValidationContext,
  getCashReceiptMetaOverlay,
} from "./cash-receipts.repository.js";
import {
  createCashReceiptBodySchema,
  listCashReceiptsQuerySchema,
} from "./cash-receipts.schema.js";

const PAYABLE_INVOICE_STATUSES = new Set([
  "ISSUED",
  "PARTIALLY_PAID",
  "OVERDUE",
]);

const MAX_INSTALLMENTS_PER_INVOICE = 3;

function unwrapSingleRelation(rel) {
  if (!rel) return null;
  return Array.isArray(rel) ? (rel[0] ?? null) : rel;
}

function generateReceiptNumber(receiptDate) {
  const compactDate = receiptDate.replaceAll("-", "");
  const suffix = randomBytes(3).toString("hex").toUpperCase();
  return `CR-${compactDate}-${suffix}`;
}

function resolveReceivedDates(rawReceivedAt) {
  if (!rawReceivedAt) {
    const now = new Date();
    return {
      receivedAtIso: now.toISOString(),
      receiptDate: getJakartaToday(now),
    };
  }

  if (isValidBusinessDate(rawReceivedAt)) {
    const today = getJakartaToday();
    const receivedAtIso =
      rawReceivedAt === today
        ? new Date().toISOString()
        : new Date(`${rawReceivedAt}T00:00:00.000Z`).toISOString();
    return {
      receivedAtIso,
      receiptDate: rawReceivedAt,
    };
  }

  const parsed = new Date(rawReceivedAt);
  return {
    receivedAtIso: parsed.toISOString(),
    receiptDate: getJakartaToday(parsed),
  };
}

/**
 * Mencatat penerimaan kas bertahap/cicilan atau multi-invoice secara atomik
 * (`POST /api/revenue/cash-receipts`).
 *
 * @param {unknown} rawBody
 * @param {{ userId: string, role: string }} actor
 * @param {string | null} [idempotencyKey]
 */
export async function createCashReceipt(
  rawBody,
  actor,
  idempotencyKey = null,
) {
  const input = validateWithSchema(createCashReceiptBodySchema, rawBody);

  // 1. Validasi jumlah alokasi terhadap totalAmount (> 0) menggunakan BigInt
  const totalAmountBig = toMinorBigInt(input.totalAmount, "totalAmount");
  if (totalAmountBig <= 0n) {
    throw badRequestError(
      "totalAmount wajib bernilai lebih besar dari 0.",
      "INVALID_ALLOCATION_SUM",
      { totalAmount: ["totalAmount harus > 0."] },
    );
  }

  let allocationSumBig = 0n;
  for (let i = 0; i < input.allocations.length; i += 1) {
    const itemAmountBig = toMinorBigInt(
      input.allocations[i].amount,
      `allocations.${i}.amount`,
    );
    if (itemAmountBig <= 0n) {
      throw badRequestError(
        `Nominal alokasi pada indeks ke-${i} wajib > 0.`,
        "INVALID_ALLOCATION_SUM",
        { [`allocations.${i}.amount`]: ["Nominal alokasi harus > 0."] },
      );
    }
    allocationSumBig += itemAmountBig;
  }

  if (allocationSumBig !== totalAmountBig) {
    throw badRequestError(
      `Jumlah seluruh allocations (${allocationSumBig.toString()}) wajib sama persis dengan totalAmount (${totalAmountBig.toString()}).`,
      "INVALID_ALLOCATION_SUM",
      {
        allocations: [
          "Total nominal alokasi tidak sama dengan totalAmount penerimaan kas.",
        ],
      },
    );
  }

  const bankReferenceNumber =
    input.bankReferenceNumber ?? input.bankReference ?? null;
  const invoiceIds = input.allocations.map((a) => a.invoiceId);

  // 2. Muat konteks Customer, Invoice, & histori pembayaran secara batch
  const ctx = await findCashReceiptValidationContext({
    customerId: input.customerId,
    invoiceIds,
    bankReferenceNumber,
  });

  if (!ctx) {
    throw notFoundError(
      `Customer dengan ID ${input.customerId} tidak ditemukan.`,
      "CUSTOMER_NOT_FOUND",
    );
  }

  if (ctx.duplicateBankRefReceipt) {
    throw conflictError(
      `Nomor referensi bank "${bankReferenceNumber}" sudah pernah dicatat pada penerimaan kas ${ctx.duplicateBankRefReceipt.receipt_number}.`,
      "DUPLICATE_BANK_REFERENCE",
      {
        bankReferenceNumber: [
          `Sudah terdaftar pada ${ctx.duplicateBankRefReceipt.receipt_number}.`,
        ],
      },
    );
  }

  const invoiceByIdMap = new Map(
    ctx.invoiceRows.map((row) => [Number(row.invoice_id), row]),
  );

  /** @type {Array<any>} */
  const allocationPlans = [];
  const todayJakarta = getJakartaToday();

  for (const alloc of input.allocations) {
    const invRow = invoiceByIdMap.get(alloc.invoiceId);
    if (!invRow) {
      throw notFoundError(
        `Invoice dengan ID ${alloc.invoiceId} tidak ditemukan.`,
        "INVOICE_NOT_FOUND",
      );
    }

    const doRel = unwrapSingleRelation(invRow.delivery_orders);
    const soRel = unwrapSingleRelation(doRel?.sales_orders);
    const invCustomerId =
      soRel?.customer_id !== undefined ? Number(soRel.customer_id) : null;

    if (invCustomerId !== input.customerId) {
      throw badRequestError(
        `Invoice ${invRow.invoice_number} bukan milik Customer #${input.customerId}.`,
        "INVOICE_CUSTOMER_MISMATCH",
      );
    }

    if (!PAYABLE_INVOICE_STATUSES.has(invRow.invoice_status)) {
      throw conflictError(
        `Invoice ${invRow.invoice_number} berstatus ${invRow.invoice_status} sehingga tidak dapat menerima pembayaran.`,
        "INVALID_INVOICE_STATUS",
      );
    }

    const invKey = String(invRow.invoice_id);
    const invGrandTotalBig = numericStringToMinorBigInt(
      invRow.total_amount,
      "invoiceTotal",
    );
    const priorPaidBig = ctx.paidByInvoiceBig.get(invKey) ?? 0n;
    const priorCreditedBig = ctx.creditedByInvoiceBig.get(invKey) ?? 0n;
    const currentRemainingBig =
      invGrandTotalBig - priorPaidBig - priorCreditedBig;

    if (currentRemainingBig <= 0n) {
      throw conflictError(
        `Invoice ${invRow.invoice_number} sudah tidak memiliki sisa tagihan.`,
        "INVALID_INVOICE_STATUS",
      );
    }

    const allocBig = toMinorBigInt(alloc.amount, "allocatedAmount");
    if (allocBig > currentRemainingBig) {
      throw badRequestError(
        `Alokasi pembayaran pada Invoice ${invRow.invoice_number} (${allocBig.toString()}) melebihi sisa tagihan (${currentRemainingBig.toString()}).`,
        "OVERPAYMENT_NOT_ALLOWED",
        {
          allocations: [
            `Overpayment pada ${invRow.invoice_number}: maksimal ${currentRemainingBig.toString()}.`,
          ],
        },
      );
    }

    const priorInstallments = ctx.installmentCountByInvoice?.get(invKey) ?? 0;
    if (priorInstallments >= MAX_INSTALLMENTS_PER_INVOICE) {
      throw badRequestError(
        `Invoice ${invRow.invoice_number} telah mencapai batas maksimal ${MAX_INSTALLMENTS_PER_INVOICE} kali cicilan.`,
        "MAX_INSTALLMENTS_EXCEEDED",
        {
          allocations: [
            `Batas maksimal ${MAX_INSTALLMENTS_PER_INVOICE} kali cicilan untuk ${invRow.invoice_number} telah terlampaui.`,
          ],
        },
      );
    }

    const nextInstallmentNumber = priorInstallments + 1;
    if (
      nextInstallmentNumber === MAX_INSTALLMENTS_PER_INVOICE &&
      allocBig < currentRemainingBig
    ) {
      throw badRequestError(
        "Pembayaran cicilan ke-3 wajib melunasi seluruh sisa piutang",
        "FINAL_INSTALLMENT_MUST_SETTLE",
        {
          allocations: [
            "Pembayaran cicilan ke-3 wajib melunasi seluruh sisa piutang",
          ],
        },
      );
    }

    const newPaidBig = priorPaidBig + allocBig;
    const newRemainingBig = currentRemainingBig - allocBig;
    const nextDbStatus = newRemainingBig === 0n ? "PAID" : "PARTIALLY_PAID";
    const isOverdue =
      newRemainingBig > 0n && String(invRow.due_date) < todayJakarta;
    const nextPaymentStatus =
      newRemainingBig === 0n
        ? "PAID"
        : isOverdue
          ? "OVERDUE"
          : "PARTIALLY_PAID";

    allocationPlans.push({
      invoiceId: alloc.invoiceId,
      invoiceNumber: invRow.invoice_number,
      allocatedAmountMinor: alloc.amount,
      newPaidAmountMinor: fromMinorBigIntToSafeInt(newPaidBig, "paidAmount"),
      newRemainingBalanceMinor: fromMinorBigIntToSafeInt(
        newRemainingBig,
        "remainingBalance",
      ),
      prevDbStatus: invRow.invoice_status,
      prevVersion: Number(invRow.version),
      nextDbStatus,
      nextPaymentStatus,
    });
  }

  const { receivedAtIso, receiptDate } = resolveReceivedDates(input.receivedAt);
  const receiptNumber =
    input.receiptNumber ?? generateReceiptNumber(receiptDate);

  // 3. Eksekusi transaksi atomik penerimaan kas + alokasi + update status Invoice + AR Ledger
  const { receiptId } = await createCashReceiptAtomicTx({
    customerId: input.customerId,
    customerName: ctx.customerRow.customer_name,
    receiptNumber,
    receiptDate,
    receivedAtIso,
    paymentMethod: input.paymentMethod,
    bankAccountRef: input.bankAccountRef ?? null,
    bankReferenceNumber,
    totalAmountMinor: input.totalAmount,
    notes: input.notes ?? null,
    actorUserId: actor.userId,
    allocationPlans,
  });

  const receiptDetail = await getCashReceiptDetail(String(receiptId));
  const exposureBreakdown = await computeSingleCustomerExposure(
    input.customerId,
  );

  const coreSyncStatus = await syncCashReceiptToCoreTransaction(receiptDetail, {
    actor,
    idempotencyKey,
  });

  const updatedInvoices = allocationPlans.map((plan) => ({
    invoiceId: plan.invoiceId,
    invoiceNumber: plan.invoiceNumber,
    allocatedAmount: plan.allocatedAmountMinor,
    paidAmount: plan.newPaidAmountMinor,
    remainingBalance: plan.newRemainingBalanceMinor,
    status: plan.nextDbStatus,
    paymentStatus: plan.nextPaymentStatus,
  }));

  const updatedCustomerExposure = {
    customerId: input.customerId,
    activeExposure: exposureBreakdown.activeExposureMinor,
    outstandingAr: exposureBreakdown.outstandingArMinor,
    unbilledReleasedSo: exposureBreakdown.unbilledReleasedSoMinor,
    unallocatedReceipts: exposureBreakdown.unallocatedReceiptsMinor,
  };

  const finalDto = {
    ...receiptDetail,
    updatedInvoices,
    updatedCustomerExposure,
    coreSyncStatus,
  };

  await appendAuditLog({
    actor,
    action: "CASH_RECEIPT_RECORDED",
    entityType: "cash_receipts",
    entityId: finalDto.id,
    before: null,
    after: finalDto,
    metadata: {
      idempotencyKey,
      updatedInvoices,
      updatedCustomerExposure,
    },
  });

  return finalDto;
}

/**
 * Mengambil daftar Cash Receipts terfilter & terpaginasi (`GET /api/revenue/cash-receipts`).
 * @param {URLSearchParams} searchParams
 */
export async function listCashReceipts(searchParams) {
  const rawQuery = {
    customerId: searchParams.get("customerId") ?? undefined,
    invoiceId: searchParams.get("invoiceId") ?? undefined,
    reconciliationStatus: searchParams.get("reconciliationStatus") ?? undefined,
    fromDate: searchParams.get("fromDate") ?? undefined,
    toDate: searchParams.get("toDate") ?? undefined,
    page: searchParams.get("page") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
    cursor: searchParams.get("cursor") ?? undefined,
  };

  const query = validateWithSchema(listCashReceiptsQuerySchema, rawQuery);
  const afterReceiptId = decodeCursor(query.cursor);

  const { rows, total } = await findCashReceiptsPage({
    customerId: query.customerId,
    invoiceId: query.invoiceId,
    reconciliationStatus: query.reconciliationStatus,
    fromDate: query.fromDate,
    toDate: query.toDate,
    page: query.page,
    limit: query.limit,
    afterReceiptId,
  });

  const { pageRows, nextCursor } = sliceCursorPage(
    rows,
    query.limit,
    (row) => row.receipt_id,
  );

  const items = pageRows.map((receiptRow) =>
    mapCashReceiptToDto({
      receiptRow,
      metaOverlay: getCashReceiptMetaOverlay(receiptRow.receipt_id),
    }),
  );

  return {
    items,
    total,
    nextCursor,
  };
}

/**
 * Mengambil detail lengkap satu Cash Receipt berdasarkan `id`
 * (`GET /api/revenue/cash-receipts/[id]`).
 * @param {unknown} rawId
 */
export async function getCashReceiptDetail(rawId) {
  const receiptId = validateBigIntPathParam(rawId, "id");
  const found = await findCashReceiptById(receiptId);

  if (!found) {
    throw notFoundError(
      `Cash Receipt dengan ID ${receiptId} tidak ditemukan.`,
      "CASH_RECEIPT_NOT_FOUND",
    );
  }

  return mapCashReceiptToDto({
    receiptRow: found,
    metaOverlay: getCashReceiptMetaOverlay(receiptId),
  });
}
