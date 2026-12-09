/**
 * Business Service — Modul Umur Piutang (AR Aging) & Persetujuan Tinjauan (Sesi 5)
 *
 * Menegakkan:
 * 1. Kalkulasi umur piutang 100% berbasis `BigInt` (`remainingBalance > 0`) berdasarkan
 *    selisih hari kalender `asOfDate - dueDate`:
 *    - `current`    : `<= 0` hari
 *    - `days1To30`  : `1..30` hari
 *    - `days31To60` : `31..60` hari
 *    - `days61To90` : `61..90` hari
 *    - `over90`     : `> 90` hari
 * 2. Snapshot immutable Tinjauan Umur Piutang (`PENDING_APPROVAL`) beserta `createdByUserId`.
 * 3. Persetujuan Tinjauan (`aging:approve` — `MANAGER_APPROVER`) dengan:
 *    - Penolakan status selain `PENDING_APPROVAL` (`409 INVALID_REVIEW_STATUS`)
 *    - Aturan **Segregation of Duties** ketat via `assertNotCreator` (`403 SOD_VIOLATION`)
 */

import { randomBytes } from "node:crypto";
import { appendAuditLog } from "../../core-bridge/audit.bridge.js";
import { assertNotCreator } from "../../core-bridge/auth.bridge.js";
import {
  fromMinorBigIntToSafeInt,
  numericStringToMinorBigInt,
} from "../../core-bridge/money.bridge.js";
import { diffCalendarDays, getJakartaToday } from "../../lib/dates.js";
import { conflictError, notFoundError } from "../../lib/errors.js";
import { decodeCursor, sliceCursorPage } from "../../lib/pagination.js";
import {
  validateBigIntPathParam,
  validateWithSchema,
} from "../../lib/validation.js";
import { mapArAgingReviewRowToDto } from "./ar-aging.mapper.js";
import {
  findArAgingReviewById,
  findArAgingReviewsPage,
  findOpenInvoicesForAgingBatch,
  insertArAgingReview,
  updateArAgingReviewDecision,
} from "./ar-aging.repository.js";
import {
  approveArAgingReviewBodySchema,
  createArAgingReviewBodySchema,
  getArAgingQuerySchema,
  listArAgingReviewsQuerySchema,
} from "./ar-aging.schema.js";

function unwrapSingleRelation(rel) {
  if (!rel) return null;
  return Array.isArray(rel) ? (rel[0] ?? null) : rel;
}

function generateReviewNumber(asOfDate) {
  const compactDate = asOfDate.replaceAll("-", "");
  const suffix = randomBytes(3).toString("hex").toUpperCase();
  return `ARA-${compactDate}-${suffix}`;
}

function createZeroBucketBig() {
  return {
    current: 0n,
    days1To30: 0n,
    days31To60: 0n,
    days61To90: 0n,
    over90: 0n,
    totalOutstanding: 0n,
  };
}

function resolveBucketKey(daysPastDue) {
  if (daysPastDue <= 0) return "current";
  if (daysPastDue <= 30) return "days1To30";
  if (daysPastDue <= 60) return "days31To60";
  if (daysPastDue <= 90) return "days61To90";
  return "over90";
}

function serializeBucketBig(bucketBig) {
  return {
    current: fromMinorBigIntToSafeInt(bucketBig.current, "current"),
    days1To30: fromMinorBigIntToSafeInt(bucketBig.days1To30, "days1To30"),
    days31To60: fromMinorBigIntToSafeInt(bucketBig.days31To60, "days31To60"),
    days61To90: fromMinorBigIntToSafeInt(bucketBig.days61To90, "days61To90"),
    over90: fromMinorBigIntToSafeInt(bucketBig.over90, "over90"),
    totalOutstanding: fromMinorBigIntToSafeInt(
      bucketBig.totalOutstanding,
      "totalOutstanding",
    ),
  };
}

/**
 * Mesin kalkulasi Umur Piutang (`BigInt`) pada tanggal acuan `asOfDate`.
 * @param {{ asOfDate: string, customerId?: string }} params
 */
async function computeArAgingReportData({ asOfDate, customerId }) {
  const { invoiceRows, allocRows, validatedReceiptIdSet, creditNoteRows } =
    await findOpenInvoicesForAgingBatch({ customerId });

  /** @type {Map<string, bigint>} */
  const paidPerInvoiceBig = new Map();
  const seenAllocKeys = new Set();
  for (const alloc of allocRows) {
    const key =
      alloc.allocation_id !== undefined && alloc.allocation_id !== null
        ? String(alloc.allocation_id)
        : `${alloc.receipt_id}:${alloc.invoice_id}`;
    if (seenAllocKeys.has(key)) continue;
    seenAllocKeys.add(key);

    if (!validatedReceiptIdSet.has(String(alloc.receipt_id))) continue;
    const invKey = String(alloc.invoice_id);
    paidPerInvoiceBig.set(
      invKey,
      (paidPerInvoiceBig.get(invKey) ?? 0n) +
        numericStringToMinorBigInt(alloc.applied_amount, "appliedAmount"),
    );
  }

  /** @type {Map<string, bigint>} */
  const creditedPerInvoiceBig = new Map();
  const seenCnKeys = new Set();
  for (const cn of creditNoteRows) {
    if (cn.cn_id !== undefined && cn.cn_id !== null) {
      const ck = String(cn.cn_id);
      if (seenCnKeys.has(ck)) continue;
      seenCnKeys.add(ck);
    }
    const invKey = String(cn.invoice_id);
    creditedPerInvoiceBig.set(
      invKey,
      (creditedPerInvoiceBig.get(invKey) ?? 0n) +
        numericStringToMinorBigInt(cn.cn_amount, "cnAmount"),
    );
  }

  const grandBucketsBig = createZeroBucketBig();
  /** @type {Map<number, any>} */
  const customerGroupMap = new Map();
  let totalOpenInvoices = 0;

  for (const invRow of invoiceRows) {
    const invKey = String(invRow.invoice_id);
    const totalBig = numericStringToMinorBigInt(
      invRow.total_amount,
      "totalAmount",
    );
    const paidBig = paidPerInvoiceBig.get(invKey) ?? 0n;
    const creditedBig = creditedPerInvoiceBig.get(invKey) ?? 0n;
    const remainingBig = totalBig - paidBig - creditedBig;

    if (remainingBig <= 0n) {
      continue;
    }

    const doRel = unwrapSingleRelation(invRow.delivery_orders);
    const soRel = unwrapSingleRelation(doRel?.sales_orders);
    const custRel = unwrapSingleRelation(soRel?.customers);
    const custId =
      custRel?.customer_id !== undefined
        ? Number(custRel.customer_id)
        : soRel?.customer_id !== undefined
          ? Number(soRel.customer_id)
          : 0;

    const daysPastDue = diffCalendarDays(asOfDate, invRow.due_date);
    const bucketKey = resolveBucketKey(daysPastDue);

    grandBucketsBig[bucketKey] += remainingBig;
    grandBucketsBig.totalOutstanding += remainingBig;
    totalOpenInvoices += 1;

    let custEntry = customerGroupMap.get(custId);
    if (!custEntry) {
      custEntry = {
        customerId: custId,
        customerCode: custRel?.customer_code ?? null,
        customerName: custRel?.customer_name ?? `Customer #${custId}`,
        bucketsBig: createZeroBucketBig(),
        invoices: [],
      };
      customerGroupMap.set(custId, custEntry);
    }

    custEntry.bucketsBig[bucketKey] += remainingBig;
    custEntry.bucketsBig.totalOutstanding += remainingBig;
    custEntry.invoices.push({
      invoiceId: Number(invRow.invoice_id),
      invoiceNumber: invRow.invoice_number,
      soNumber: soRel?.so_number ?? null,
      invoiceDate: invRow.invoice_date,
      dueDate: invRow.due_date,
      daysPastDue,
      agingBucket: bucketKey,
      grandTotal: fromMinorBigIntToSafeInt(totalBig, "grandTotal"),
      paidAmount: fromMinorBigIntToSafeInt(paidBig, "paidAmount"),
      creditedAmount: fromMinorBigIntToSafeInt(creditedBig, "creditedAmount"),
      remainingBalance: fromMinorBigIntToSafeInt(
        remainingBig,
        "remainingBalance",
      ),
      status: invRow.invoice_status,
    });
  }

  const serializedSummary = serializeBucketBig(grandBucketsBig);
  const customers = [...customerGroupMap.values()]
    .sort((a, b) => a.customerId - b.customerId)
    .map((entry) => {
      const custBuckets = serializeBucketBig(entry.bucketsBig);
      return {
        customerId: entry.customerId,
        customerCode: entry.customerCode,
        customerName: entry.customerName,
        openInvoiceCount: entry.invoices.length,
        ...custBuckets,
        buckets: custBuckets,
        invoices: entry.invoices,
      };
    });

  return {
    asOfDate,
    customerFilterId: customerId ? Number(customerId) : null,
    currency: "IDR",
    totalOpenInvoices,
    summary: serializedSummary,
    buckets: serializedSummary,
    customers,
  };
}

/**
 * Menghasilkan laporan Umur Piutang (AR Aging) secara live (`GET /api/revenue/ar-aging`).
 * @param {URLSearchParams} searchParams
 */
export async function getArAgingReport(searchParams) {
  const rawQuery = {
    asOfDate: searchParams.get("asOfDate") ?? undefined,
    customerId: searchParams.get("customerId") ?? undefined,
  };
  const query = validateWithSchema(getArAgingQuerySchema, rawQuery);
  const asOfDate = query.asOfDate ?? getJakartaToday();

  return computeArAgingReportData({
    asOfDate,
    customerId: query.customerId,
  });
}

/**
 * Mengambil daftar snapshot Tinjauan Umur Piutang (`GET /api/revenue/ar-aging/reviews`).
 * @param {URLSearchParams} searchParams
 */
export async function listArAgingReviews(searchParams) {
  const rawQuery = {
    status: searchParams.get("status") ?? undefined,
    page: searchParams.get("page") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
    cursor: searchParams.get("cursor") ?? undefined,
  };
  const query = validateWithSchema(listArAgingReviewsQuerySchema, rawQuery);
  const afterReviewId = decodeCursor(query.cursor);

  const { rows, total } = await findArAgingReviewsPage({
    status: query.status,
    page: query.page,
    limit: query.limit,
    afterReviewId,
  });

  const { pageRows, nextCursor } = sliceCursorPage(
    rows,
    query.limit,
    (row) => row.review_id,
  );

  const items = pageRows.map((row) =>
    mapArAgingReviewRowToDto(row, { includeSnapshot: false }),
  );

  return {
    items,
    total,
    nextCursor,
  };
}

/**
 * Mengambil detail satu snapshot Tinjauan Umur Piutang (`GET /api/revenue/ar-aging/reviews/[id]`).
 * @param {unknown} rawId
 */
export async function getArAgingReviewDetail(rawId) {
  const reviewId = validateBigIntPathParam(rawId, "id");
  const found = await findArAgingReviewById(reviewId);
  if (!found) {
    throw notFoundError(
      `Tinjauan Umur Piutang dengan ID ${reviewId} tidak ditemukan.`,
      "AR_AGING_REVIEW_NOT_FOUND",
    );
  }
  return mapArAgingReviewRowToDto(found, { includeSnapshot: true });
}

/**
 * Menyimpan snapshot Tinjauan Umur Piutang berstatus `PENDING_APPROVAL`
 * (`POST /api/revenue/ar-aging/reviews`).
 *
 * @param {unknown} rawBody
 * @param {{ userId: string, role: string }} actor
 * @param {string | null} [idempotencyKey]
 */
export async function createArAgingReviewSnapshot(
  rawBody,
  actor,
  idempotencyKey = null,
) {
  const input = validateWithSchema(
    createArAgingReviewBodySchema,
    rawBody ?? {},
  );
  const asOfDate = input.asOfDate ?? getJakartaToday();
  const report = await computeArAgingReportData({
    asOfDate,
    customerId:
      input.customerId !== undefined ? String(input.customerId) : undefined,
  });

  const reviewNumber = generateReviewNumber(asOfDate);
  const insertedRow = await insertArAgingReview({
    reviewNumber,
    asOfDate,
    customerFilterId: input.customerId ?? null,
    totalOpenInvoices: report.totalOpenInvoices,
    buckets: report.buckets,
    snapshotPayload: report,
    notes: input.notes ?? null,
    createdByUserId: actor.userId,
  });

  const dto = mapArAgingReviewRowToDto(insertedRow, { includeSnapshot: true });

  await appendAuditLog({
    actor,
    action: "AR_AGING_REVIEW_SUBMITTED",
    entityType: "ar_aging_reviews",
    entityId: dto.id,
    before: null,
    after: dto,
    metadata: { idempotencyKey },
  });

  return dto;
}

/**
 * Memproses keputusan persetujuan/penolakan Tinjauan Umur Piutang dengan aturan SoD ketat
 * (`POST /api/revenue/ar-aging/reviews/[id]/approve`).
 *
 * @param {unknown} rawId
 * @param {unknown} rawBody
 * @param {{ userId: string, role: string }} actor
 * @param {string | null} [idempotencyKey]
 */
export async function approveArAgingReview(
  rawId,
  rawBody,
  actor,
  idempotencyKey = null,
) {
  const reviewId = validateBigIntPathParam(rawId, "id");
  const input = validateWithSchema(approveArAgingReviewBodySchema, rawBody);

  const existingRow = await findArAgingReviewById(reviewId);
  if (!existingRow) {
    throw notFoundError(
      `Tinjauan Umur Piutang dengan ID ${reviewId} tidak ditemukan.`,
      "AR_AGING_REVIEW_NOT_FOUND",
    );
  }

  if (existingRow.review_status !== "PENDING_APPROVAL") {
    throw conflictError(
      `Tinjauan Umur Piutang ${existingRow.review_number} sudah berstatus ${existingRow.review_status} dan tidak dapat diputuskan ulang.`,
      "INVALID_REVIEW_STATUS",
    );
  }

  // Aturan Segregation of Duties ketat: penyetuju dilarang sama dengan pembuat snapshot (403 SOD_VIOLATION)
  assertNotCreator(actor, existingRow.created_by, "Tinjauan Umur Piutang");

  const currentVersion = Number(existingRow.version);
  if (
    input.expectedVersion !== undefined &&
    input.expectedVersion !== currentVersion
  ) {
    throw conflictError(
      `Versi Tinjauan Umur Piutang tidak cocok (expectedVersion=${input.expectedVersion}, actualVersion=${currentVersion}).`,
      "VERSION_CONFLICT",
    );
  }

  const beforeDto = mapArAgingReviewRowToDto(existingRow, {
    includeSnapshot: false,
  });
  const reviewedAtIso = new Date().toISOString();

  const updatedRow = await updateArAgingReviewDecision({
    reviewId,
    currentVersion,
    decision: input.decision,
    reviewedByUserId: actor.userId,
    reviewedAtIso,
    approvalNotes: input.approvalNotes ?? null,
  });

  const finalDto = mapArAgingReviewRowToDto(updatedRow, {
    includeSnapshot: true,
  });

  await appendAuditLog({
    actor,
    action:
      input.decision === "APPROVED"
        ? "AR_AGING_REVIEW_APPROVED"
        : "AR_AGING_REVIEW_REJECTED",
    entityType: "ar_aging_reviews",
    entityId: finalDto.id,
    before: beforeDto,
    after: finalDto,
    metadata: {
      idempotencyKey,
      decision: input.decision,
    },
  });

  return finalDto;
}
