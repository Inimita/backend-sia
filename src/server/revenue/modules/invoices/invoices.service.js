/**
 * Business Service — Modul Billing / Invoicing, 3-Way Matching, & AR (Sesi 4)
 *
 * Menegakkan:
 * 1. Validasi ketat 3-Way Matching (Confirmed SO vs Signed DO vs Invoice):
 *    - `400 DO_SO_MISMATCH` jika ada DO bukan milik `salesOrderId`.
 *    - `409 DO_NOT_SIGNED` jika ada DO belum berstatus `SIGNED` dengan bukti lengkap.
 *    - `409 DO_ALREADY_INVOICED` jika ada DO yang sudah pernah ditagih pada faktur aktif.
 *    - `422 THREE_WAY_MATCH_FAILED` beserta daftar `discrepancies` rinci jika kuantitas/harga tidak cocok.
 * 2. Presisi `BigInt` (`money.bridge.js`) untuk `subtotal`, alokasi proporsional diskon SO
 *    (bebas selisih 1 sen pada faktur pelunasan terakhir), `dpp`, `ppn` (`taxRateBps`), dan `grandTotal`.
 * 3. Transaksi atomik penerbitan `invoices` + `invoice_details` + `invoice_delivery_orders` + `ar_ledgers`.
 * 4. Sinkronisasi terisolasi via `core-transaction.adapter.js` (`transaksi` & `perhitungan_pajak`).
 */

import { randomBytes } from "node:crypto";
import { syncInvoiceToCoreTransaction } from "../../adapters/core-transaction.adapter.js";
import { appendAuditLog } from "../../core-bridge/audit.bridge.js";
import {
  addMinor,
  fromMinorBigIntToSafeInt,
  mulQtyMinor,
  numericStringToMinor,
  numericStringToMinorBigInt,
  subMinor,
  toMinorBigInt,
} from "../../core-bridge/money.bridge.js";
import {
  addCalendarDays,
  getJakartaToday,
  isValidBusinessDate,
} from "../../lib/dates.js";
import {
  badRequestError,
  conflictError,
  notFoundError,
  unprocessableError,
} from "../../lib/errors.js";
import { decodeCursor, sliceCursorPage } from "../../lib/pagination.js";
import {
  validateBigIntPathParam,
  validateWithSchema,
} from "../../lib/validation.js";
import { mapInvoiceToDto } from "./invoices.mapper.js";
import {
  createInvoiceAtomicTx,
  findInvoiceById,
  findInvoicesFinancialAndDoEnrichmentBatch,
  findInvoicesPage,
  findThreeWayMatchContext,
  getInvoiceExtendedMetaOverlay,
  persistInvoiceCoreSyncResult,
} from "./invoices.repository.js";
import {
  cancelPPNKeluaranForInvoice,
  resolveTarifDanHitungPPNKeluaran,
} from "@/modules/perpajakan/ppn/ppn.service";
import {
  createInvoiceBodySchema,
  formatTaxBpsAsPercent,
  listInvoicesQuerySchema,
  threeWayMatchBodySchema,
} from "./invoices.schema.js";

const UNAPPROVED_SO_STATUSES = new Set([
  "DRAFT",
  "PENDING_APPROVAL",
  "CANCELLED",
]);

function generateInvoiceNumber(invoiceDate) {
  const compactDate = invoiceDate.replaceAll("-", "");
  const suffix = randomBytes(3).toString("hex").toUpperCase();
  return `INV-${compactDate}-${suffix}`;
}

function resolveIssuedDates(rawIssuedAt) {
  if (!rawIssuedAt) {
    const now = new Date();
    return {
      issuedAtIso: now.toISOString(),
      invoiceDate: getJakartaToday(now),
    };
  }

  if (isValidBusinessDate(rawIssuedAt)) {
    const today = getJakartaToday();
    const issuedAtIso =
      rawIssuedAt === today
        ? new Date().toISOString()
        : new Date(`${rawIssuedAt}T00:00:00.000Z`).toISOString();
    return {
      issuedAtIso,
      invoiceDate: rawIssuedAt,
    };
  }

  const parsed = new Date(rawIssuedAt);
  return {
    issuedAtIso: parsed.toISOString(),
    invoiceDate: getJakartaToday(parsed),
  };
}

/**
 * Mesin inti evaluasi 3-Way Matching & kalkulasi nominal faktur berbasis `BigInt`.
 * Dipakai bersama oleh `POST /api/revenue/invoices/three-way-match` dan `POST /api/revenue/invoices`.
 */
async function evaluateThreeWayMatchAndPricing(validatedInput) {
  const salesOrderId = /** @type {number} */ (
    validatedInput.salesOrderId ?? validatedInput.soId
  );
  const deliveryOrderIds = validatedInput.deliveryOrderIds;

  const ctx = await findThreeWayMatchContext({
    salesOrderId,
    deliveryOrderIds,
  });

  if (!ctx) {
    throw notFoundError(
      `Sales Order dengan ID ${salesOrderId} tidak ditemukan.`,
      "SALES_ORDER_NOT_FOUND",
    );
  }

  const doById = new Map(
    ctx.requestedDoRows.map((row) => [Number(row.do_id), row]),
  );

  // Pastikan seluruh DO ditemukan
  const missingDoIds = deliveryOrderIds.filter((id) => !doById.has(id));
  if (missingDoIds.length > 0) {
    throw notFoundError(
      `Delivery Order tidak ditemukan untuk ID: ${missingDoIds.join(", ")}.`,
      "DELIVERY_ORDER_NOT_FOUND",
    );
  }

  const orderedRequestedDos = deliveryOrderIds.map((id) =>
    /** @type {Record<string, any>} */ (doById.get(id)),
  );

  // 1. Validasi seluruh DO milik `salesOrderId` yang sama -> `400 DO_SO_MISMATCH`
  const mismatchedDos = orderedRequestedDos.filter(
    (doRow) => Number(doRow.so_id) !== salesOrderId,
  );
  if (mismatchedDos.length > 0) {
    const detail = mismatchedDos
      .map((d) => `${d.do_number} (soId=${d.so_id})`)
      .join(", ");
    throw badRequestError(
      `Delivery Order berikut bukan milik Sales Order #${salesOrderId}: ${detail}.`,
      "DO_SO_MISMATCH",
      {
        deliveryOrderIds: mismatchedDos.map(
          (d) =>
            `DO #${d.do_id} (${d.do_number}) terkait ke SO #${d.so_id}, bukan SO #${salesOrderId}.`,
        ),
      },
    );
  }

  // 2. Validasi seluruh DO sudah `SIGNED` dengan bukti lengkap -> `409 DO_NOT_SIGNED`
  const unsignedDos = orderedRequestedDos.filter(
    (doRow) =>
      doRow.delivery_status !== "SIGNED" ||
      !doRow.signed_by_name ||
      !doRow.signed_do_file ||
      !doRow.signed_do_date,
  );
  if (unsignedDos.length > 0) {
    const detail = unsignedDos
      .map((d) => `${d.do_number} (status=${d.delivery_status})`)
      .join(", ");
    throw conflictError(
      `Faktur tidak dapat diterbitkan karena Delivery Order belum berstatus SIGNED dengan bukti lengkap: ${detail}.`,
      "DO_NOT_SIGNED",
      {
        deliveryOrderIds: unsignedDos.map(
          (d) => `DO #${d.do_id} (${d.do_number}) masih berstatus ${d.delivery_status}.`,
        ),
      },
    );
  }

  // 3. Validasi tidak ada DO yang sudah pernah ditagih di faktur aktif -> `409 DO_ALREADY_INVOICED`
  const alreadyInvoicedDos = orderedRequestedDos.filter((doRow) =>
    ctx.invoicedDoMap.has(String(doRow.do_id)),
  );
  if (alreadyInvoicedDos.length > 0) {
    const detail = alreadyInvoicedDos
      .map(
        (d) =>
          `${d.do_number} (sudah ditagih di ${ctx.invoicedDoMap.get(String(d.do_id))})`,
      )
      .join(", ");
    throw conflictError(
      `Penagihan ganda ditolak: ${detail}.`,
      "DO_ALREADY_INVOICED",
      {
        deliveryOrderIds: alreadyInvoicedDos.map(
          (d) =>
            `DO #${d.do_id} (${d.do_number}) sudah ditagih pada faktur ${ctx.invoicedDoMap.get(String(d.do_id))}.`,
        ),
      },
    );
  }

  // 4. Rekonsiliasi kuantitas & harga satuan 3-Way Match (SO vs Signed DO vs draf items klien)
  const discrepancies = [];

  if (UNAPPROVED_SO_STATUSES.has(ctx.soRow.order_status)) {
    discrepancies.push(
      `Sales Order #${salesOrderId} masih berstatus ${ctx.soRow.order_status} (belum terkonfirmasi).`,
    );
  }

  const soDetailByProduct = new Map();
  for (const row of ctx.soDetailRows) {
    soDetailByProduct.set(Number(row.product_id), {
      soDetailId: Number(row.so_detail_id),
      productId: Number(row.product_id),
      orderedQty: Number(row.quantity),
      unitPriceMinor: numericStringToMinor(row.unit_price, "unitPrice"),
    });
  }

  // Hitung kuantitas yang sudah pernah ditagih pada faktur aktif lain milik SO ini
  /** @type {Map<number, number>} */
  const priorInvoicedQtyByProduct = new Map();
  let priorInvoicedSubtotalBig = 0n;
  let priorInvoicedDiscountBig = 0n;

  for (const inv of ctx.existingSoActiveInvoices) {
    priorInvoicedSubtotalBig += numericStringToMinorBigInt(
      inv.subtotal,
      "priorSubtotal",
    );
    priorInvoicedDiscountBig += numericStringToMinorBigInt(
      inv.discount_amount,
      "priorDiscount",
    );
    for (const det of inv.invoice_details ?? []) {
      const pid = Number(det.product_id);
      priorInvoicedQtyByProduct.set(
        pid,
        (priorInvoicedQtyByProduct.get(pid) ?? 0) + Number(det.quantity),
      );
    }
  }

  // Agregasi kuantitas terkirim per produk dari kumpulan Signed DO yang dipilih
  /** @type {Map<number, number>} */
  const signedDoQtyByProduct = new Map();
  for (const dd of ctx.requestedDoDetailRows) {
    const pid = Number(dd.product_id);
    signedDoQtyByProduct.set(
      pid,
      (signedDoQtyByProduct.get(pid) ?? 0) + Number(dd.qty_shipped),
    );
  }

  if (signedDoQtyByProduct.size === 0) {
    discrepancies.push(
      "Signed Delivery Order yang dipilih tidak memiliki rincian item pengiriman.",
    );
  }

  for (const [productId, shippedQty] of signedDoQtyByProduct.entries()) {
    const soItem = soDetailByProduct.get(productId);
    if (!soItem) {
      discrepancies.push(
        `Produk #${productId} pada Signed DO tidak terdaftar pada Sales Order #${salesOrderId}.`,
      );
      continue;
    }

    const priorBilled = priorInvoicedQtyByProduct.get(productId) ?? 0;
    if (priorBilled + shippedQty > soItem.orderedQty) {
      discrepancies.push(
        `Produk #${productId}: akumulasi penagihan (${priorBilled + shippedQty}) melebihi kuantitas pesanan SO (${soItem.orderedQty}).`,
      );
    }
  }

  // Verifikasi silang jika klien mengirimkan draf `items` eksplisit
  if (Array.isArray(validatedInput.items)) {
    const clientItemsByProduct = new Map();
    for (const clientItem of validatedInput.items) {
      if (clientItemsByProduct.has(clientItem.productId)) {
        discrepancies.push(
          `Draf item klien memuat productId duplikat: #${clientItem.productId}.`,
        );
      }
      clientItemsByProduct.set(clientItem.productId, clientItem);
    }

    for (const [productId, signedQty] of signedDoQtyByProduct.entries()) {
      const clientItem = clientItemsByProduct.get(productId);
      const soItem = soDetailByProduct.get(productId);

      if (!clientItem) {
        discrepancies.push(
          `Produk #${productId} (qty Signed DO: ${signedQty}) tidak disertakan pada draf item faktur klien.`,
        );
        continue;
      }

      if (clientItem.quantity !== signedQty) {
        discrepancies.push(
          `Ketidakcocokan kuantitas produk #${productId}: draf faktur=${clientItem.quantity}, Signed DO=${signedQty}.`,
        );
      }

      if (
        clientItem.salesOrderItemId !== undefined &&
        soItem &&
        clientItem.salesOrderItemId !== soItem.soDetailId
      ) {
        discrepancies.push(
          `Ketidakcocokan salesOrderItemId produk #${productId}: draf faktur=${clientItem.salesOrderItemId}, Sales Order=${soItem.soDetailId}.`,
        );
      }

      if (
        clientItem.unitPrice !== undefined &&
        soItem &&
        clientItem.unitPrice !== soItem.unitPriceMinor
      ) {
        discrepancies.push(
          `Ketidakcocokan harga satuan produk #${productId}: draf faktur=${clientItem.unitPrice}, Sales Order=${soItem.unitPriceMinor}.`,
        );
      }

      if (clientItem.lineTotal !== undefined && soItem) {
        const expectedLineTotalMinor = mulQtyMinor(
          soItem.unitPriceMinor,
          signedQty,
        );
        if (clientItem.lineTotal !== expectedLineTotalMinor) {
          discrepancies.push(
            `Ketidakcocokan lineTotal produk #${productId}: draf faktur=${clientItem.lineTotal}, seharusnya=${expectedLineTotalMinor}.`,
          );
        }
      }
    }

    for (const clientProductId of clientItemsByProduct.keys()) {
      if (!signedDoQtyByProduct.has(clientProductId)) {
        discrepancies.push(
          `Produk #${clientProductId} pada draf faktur tidak terdapat pada Signed DO yang dipilih.`,
        );
      }
    }
  }

  if (discrepancies.length > 0) {
    throw unprocessableError(
      `Validasi 3-Way Matching gagal dengan ${discrepancies.length} ketidaksesuaian.`,
      "THREE_WAY_MATCH_FAILED",
      { discrepancies },
    );
  }

  // 5. Hitung tanggal terbit invoice terlebih dahulu untuk lookup tarif PPN aktif pada tanggal tersebut
  const customerRel = Array.isArray(ctx.soRow.customers)
    ? ctx.soRow.customers[0]
    : ctx.soRow.customers;
  const paymentTermDays = Number(customerRel?.payment_term_days ?? 0);
  const { issuedAtIso, invoiceDate } = resolveIssuedDates(
    validatedInput.issuedAt,
  );
  const dueDate = addCalendarDays(invoiceDate, paymentTermDays);

  // 6. Kalkulasi deterministik `BigInt` untuk subtotal, alokasi diskon proporsional SO, DPP komersial, DPP Nilai Lain (11/12), PPN (tarif aktif master), & grandTotal
  const matchedItems = [];
  for (const [productId, quantity] of signedDoQtyByProduct.entries()) {
    const soItem = /** @type {any} */ (soDetailByProduct.get(productId));
    const lineTotalMinor = mulQtyMinor(soItem.unitPriceMinor, quantity);
    matchedItems.push({
      salesOrderItemId: soItem.soDetailId,
      productId,
      orderedQtyOnSo: soItem.orderedQty,
      signedDoQuantity: quantity,
      quantity,
      unitPriceMinor: soItem.unitPriceMinor,
      unitPrice: soItem.unitPriceMinor,
      lineTotalMinor,
      lineTotal: lineTotalMinor,
    });
  }

  const subtotalMinor = addMinor(
    ...matchedItems.map((it) => it.lineTotalMinor),
  );
  const subtotalBig = toMinorBigInt(subtotalMinor, "subtotal");
  const soSubtotalBig = numericStringToMinorBigInt(
    ctx.soRow.subtotal,
    "soSubtotal",
  );
  const soDiscountBig = numericStringToMinorBigInt(
    ctx.soRow.discount_amount,
    "soDiscount",
  );

  let invoiceDiscountBig = 0n;
  if (soDiscountBig > 0n && soSubtotalBig > 0n && subtotalBig > 0n) {
    const remainingSoDiscountBig =
      soDiscountBig > priorInvoicedDiscountBig
        ? soDiscountBig - priorInvoicedDiscountBig
        : 0n;

    if (priorInvoicedSubtotalBig + subtotalBig >= soSubtotalBig) {
      // Faktur pelunasan terakhir menyerap tepat sisa diskon SO agar total DPP seluruh faktur === total SO (bebas selisih 1 sen)
      invoiceDiscountBig = remainingSoDiscountBig;
    } else {
      const proportionalBig =
        (soDiscountBig * subtotalBig + soSubtotalBig / 2n) / soSubtotalBig;
      invoiceDiscountBig =
        proportionalBig <= remainingSoDiscountBig
          ? proportionalBig
          : remainingSoDiscountBig;
    }
  }
  if (invoiceDiscountBig > subtotalBig) {
    invoiceDiscountBig = subtotalBig;
  }

  const discountTotalMinor = fromMinorBigIntToSafeInt(
    invoiceDiscountBig,
    "discountTotal",
  );
  const dppMinor = subMinor(subtotalMinor, discountTotalMinor);

  const hasilPpn = await resolveTarifDanHitungPPNKeluaran({
    invoiceDate,
    dppKomersialMinor: dppMinor,
  });

  const linkedDos = orderedRequestedDos.map((d) => ({
    doId: Number(d.do_id),
    doNumber: String(d.do_number),
    signedByName: d.signed_by_name,
    signedAt: d.signed_at,
  }));

  return {
    matched: true,
    salesOrderId,
    soNumber: ctx.soRow.so_number,
    customerId: Number(ctx.soRow.customer_id),
    customerName: customerRel?.customer_name ?? null,
    paymentTermDays,
    linkedDos,
    deliveryOrderIds: linkedDos.map((d) => d.doId),
    deliveryOrderNumbers: linkedDos.map((d) => d.doNumber),
    issuedAtIso,
    invoiceDate,
    dueDate,
    subtotalMinor,
    discountTotalMinor,
    dppMinor,
    dppKomersialMinor: hasilPpn.dppKomersialMinor,
    dppNilaiLainMinor: hasilPpn.dppNilaiLainMinor,
    idTarifPpn: hasilPpn.idTarifPpn,
    skemaDpp: hasilPpn.skemaDpp,
    taxRateBps: hasilPpn.tarifBps,
    taxRate: formatTaxBpsAsPercent(hasilPpn.tarifBps),
    taxAmountMinor: hasilPpn.taxAmountMinor,
    grandTotalMinor: hasilPpn.grandTotalMinor,
    matchedItems,
  };
}

/**
 * Preview & validasi ketat 3-Way Matching tanpa menulis ke database
 * (`POST /api/revenue/invoices/three-way-match`).
 * @param {unknown} rawBody
 */
export async function previewThreeWayMatch(rawBody) {
  const input = validateWithSchema(threeWayMatchBodySchema, rawBody);
  const evaluated = await evaluateThreeWayMatchAndPricing(input);

  return {
    matched: true,
    salesOrderId: evaluated.salesOrderId,
    soNumber: evaluated.soNumber,
    customerId: evaluated.customerId,
    customerName: evaluated.customerName,
    deliveryOrderIds: evaluated.deliveryOrderIds,
    deliveryOrderNumbers: evaluated.deliveryOrderNumbers,
    invoiceDate: evaluated.invoiceDate,
    dueDate: evaluated.dueDate,
    paymentTermDays: evaluated.paymentTermDays,
    currency: "IDR",
    subtotal: evaluated.subtotalMinor,
    discountTotal: evaluated.discountTotalMinor,
    dpp: evaluated.dppMinor,
    dppKomersial: evaluated.dppKomersialMinor,
    dppNilaiLain: evaluated.dppNilaiLainMinor,
    idTarifPpn: evaluated.idTarifPpn,
    skemaDpp: evaluated.skemaDpp,
    taxRateBps: evaluated.taxRateBps,
    taxRate: evaluated.taxRate,
    taxAmount: evaluated.taxAmountMinor,
    grandTotal: evaluated.grandTotalMinor,
    discrepancies: [],
    items: evaluated.matchedItems.map((it) => ({
      salesOrderItemId: it.salesOrderItemId,
      productId: it.productId,
      orderedQtyOnSo: it.orderedQtyOnSo,
      signedDoQuantity: it.signedDoQuantity,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      lineTotal: it.lineTotal,
    })),
  };
}

/**
 * Menerbitkan Customer Invoice baru secara atomik setelah lulus 3-Way Matching,
 * mencatat Piutang Usaha (`ar_ledgers`), dan memanggil `core-transaction.adapter.js`
 * (`POST /api/revenue/invoices`).
 *
 * @param {unknown} rawBody
 * @param {{ userId: string, role: string }} actor
 * @param {string | null} [idempotencyKey]
 */
export async function createCustomerInvoice(
  rawBody,
  actor,
  idempotencyKey = null,
) {
  const input = validateWithSchema(createInvoiceBodySchema, rawBody);
  const evaluated = await evaluateThreeWayMatchAndPricing(input);

  const invoiceNumber =
    input.invoiceNumber ?? generateInvoiceNumber(evaluated.invoiceDate);

  const { invoiceId } = await createInvoiceAtomicTx({
    salesOrderId: evaluated.salesOrderId,
    soNumber: evaluated.soNumber,
    customerId: evaluated.customerId,
    customerName: evaluated.customerName,
    linkedDos: evaluated.linkedDos,
    invoiceNumber,
    efakturNumber: input.efakturNumber ?? null,
    invoiceDate: evaluated.invoiceDate,
    dueDate: evaluated.dueDate,
    issuedAtIso: evaluated.issuedAtIso,
    subtotalMinor: evaluated.subtotalMinor,
    discountTotalMinor: evaluated.discountTotalMinor,
    dppMinor: evaluated.dppMinor,
    dppNilaiLainMinor: evaluated.dppNilaiLainMinor,
    idTarifPpn: evaluated.idTarifPpn,
    taxRateBps: evaluated.taxRateBps,
    taxAmountMinor: evaluated.taxAmountMinor,
    grandTotalMinor: evaluated.grandTotalMinor,
    notes: input.notes ?? null,
    actorUserId: actor.userId,
    items: evaluated.matchedItems,
  });

  const initialDetailDto = await getInvoiceDetail(String(invoiceId));

  // Panggil adapter terisolasi untuk integrasi Core `transaksi` & `perhitungan_pajak`
  const coreSyncStatus = await syncInvoiceToCoreTransaction(initialDetailDto, {
    actor,
    idempotencyKey,
  });

  await persistInvoiceCoreSyncResult(invoiceId, coreSyncStatus);

  const threeWayMatchSummary = {
    matched: true,
    salesOrderId: evaluated.salesOrderId,
    soNumber: evaluated.soNumber,
    deliveryOrderIds: evaluated.deliveryOrderIds,
    deliveryOrderNumbers: evaluated.deliveryOrderNumbers,
    verifiedItemCount: evaluated.matchedItems.length,
  };

  const finalDto = {
    ...initialDetailDto,
    threeWayMatchSummary,
    coreSyncStatus,
  };

  await appendAuditLog({
    actor,
    action: "CUSTOMER_INVOICE_ISSUED",
    entityType: "invoices",
    entityId: finalDto.id,
    before: null,
    after: finalDto,
    metadata: {
      idempotencyKey,
      threeWayMatchSummary,
      coreSyncMode: coreSyncStatus.mode,
      coreSyncStatus: coreSyncStatus.status,
    },
  });

  return finalDto;
}

/**
 * Mengambil daftar Invoices terfilter & terpaginasi tanpa N+1 query
 * (`GET /api/revenue/invoices`).
 * @param {URLSearchParams} searchParams
 */
export async function listInvoices(searchParams) {
  const rawQuery = {
    customerId: searchParams.get("customerId") ?? undefined,
    salesOrderId:
      searchParams.get("salesOrderId") ?? searchParams.get("soId") ?? undefined,
    status: searchParams.get("status") ?? undefined,
    overdueOnly: searchParams.get("overdueOnly") ?? undefined,
    page: searchParams.get("page") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
    cursor: searchParams.get("cursor") ?? undefined,
  };

  const query = validateWithSchema(listInvoicesQuerySchema, rawQuery);
  const afterInvoiceId = decodeCursor(query.cursor);

  const { rows, total } = await findInvoicesPage({
    customerId: query.customerId,
    salesOrderId: query.salesOrderId,
    status: query.status,
    overdueOnly: query.overdueOnly,
    page: query.page,
    limit: query.limit,
    afterInvoiceId,
  });

  const { pageRows, nextCursor } = sliceCursorPage(
    rows,
    query.limit,
    (row) => row.invoice_id,
  );

  const pageInvoiceIds = pageRows.map((row) => row.invoice_id);
  const { linkedDosByInvoice, paidByInvoiceBig, creditedByInvoiceBig } =
    await findInvoicesFinancialAndDoEnrichmentBatch(pageInvoiceIds);

  const items = pageRows.map((invoiceRow) => {
    const invKey = String(invoiceRow.invoice_id);
    return mapInvoiceToDto({
      invoiceRow,
      linkedDos: linkedDosByInvoice.get(invKey) ?? [],
      paidAmountBig: paidByInvoiceBig.get(invKey) ?? 0n,
      creditedAmountBig: creditedByInvoiceBig.get(invKey) ?? 0n,
      metaOverlay: getInvoiceExtendedMetaOverlay(invoiceRow.invoice_id),
      includeFullDetail: false,
    });
  });

  return {
    items,
    total,
    nextCursor,
  };
}

/**
 * Mengambil detail lengkap satu Customer Invoice berdasarkan `id`
 * (`GET /api/revenue/invoices/[id]`).
 * @param {unknown} rawId
 */
export async function getInvoiceDetail(rawId) {
  const invoiceId = validateBigIntPathParam(rawId, "id");
  const found = await findInvoiceById(invoiceId);

  if (!found) {
    throw notFoundError(
      `Invoice dengan ID ${invoiceId} tidak ditemukan.`,
      "INVOICE_NOT_FOUND",
    );
  }

  const { linkedDosByInvoice, paidByInvoiceBig, creditedByInvoiceBig } =
    await findInvoicesFinancialAndDoEnrichmentBatch([invoiceId]);

  return mapInvoiceToDto({
    invoiceRow: found.invoiceRow,
    linkedDos: linkedDosByInvoice.get(invoiceId) ?? [],
    paidAmountBig: paidByInvoiceBig.get(invoiceId) ?? 0n,
    creditedAmountBig: creditedByInvoiceBig.get(invoiceId) ?? 0n,
    arLedgerRows: found.arLedgerRows,
    metaOverlay: getInvoiceExtendedMetaOverlay(invoiceId),
    includeFullDetail: true,
  });
}

export async function cancelCustomerInvoice(rawId, reason, actor) {
  const invoiceId = validateBigIntPathParam(rawId, "id");
  const detail = await getInvoiceDetail(invoiceId);

  if (detail.invoiceStatus === "CANCELLED") {
    throw conflictError(
      `Invoice ${detail.invoiceNumber} sudah berstatus CANCELLED.`,
      "INVOICE_ALREADY_CANCELLED",
    );
  }
  if (detail.paidAmount > 0 || detail.invoiceStatus === "PAID") {
    throw conflictError(
      `Invoice ${detail.invoiceNumber} sudah memiliki pembayaran sehingga harus diproses melalui retur / credit note.`,
      "INVOICE_HAS_PAYMENTS",
    );
  }

  const alasan = String(reason ?? "").trim() || "Pembatalan invoice";
  const { cancelInvoiceByIdTx } = await import("./invoices.repository.js");
  await cancelInvoiceByIdTx(invoiceId, alasan);
  await cancelPPNKeluaranForInvoice({
    invoiceId: Number(invoiceId),
    alasan,
  });

  await appendAuditLog({
    actor,
    action: "CUSTOMER_INVOICE_CANCELLED",
    entityType: "invoices",
    entityId: detail.id,
    before: detail,
    after: { ...detail, invoiceStatus: "CANCELLED", status: "CANCELLED" },
    metadata: { alasan },
  });

  return getInvoiceDetail(invoiceId);
}
