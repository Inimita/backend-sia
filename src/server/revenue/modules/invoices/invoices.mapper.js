/**
 * Mapper Row DB (`invoices`, `invoice_details`, `invoice_delivery_orders`, `ar_ledgers`)
 * <-> DTO JSON API (camelCase + BigInt-safe IDR minor units via `money.bridge.js`).
 */

import {
  fromMinorBigIntToSafeInt,
  numericStringToMinor,
  numericStringToMinorBigInt,
} from "../../core-bridge/money.bridge.js";
import { getJakartaToday, toUtcIsoTimestamp } from "../../lib/dates.js";
import { formatTaxBpsAsPercent } from "./invoices.schema.js";

function unwrapSingleRelation(rel) {
  if (!rel) return null;
  return Array.isArray(rel) ? (rel[0] ?? null) : rel;
}

/**
 * Memetakan baris `public.invoice_details` ke DTO item faktur.
 * @param {Record<string, any>} row
 */
export function mapInvoiceItemRowToDto(row) {
  return {
    id: Number(row.invoice_detail_id),
    invoiceDetailId: Number(row.invoice_detail_id),
    invoiceId: Number(row.invoice_id),
    productId: Number(row.product_id),
    quantity: Number(row.quantity),
    unitPrice: numericStringToMinor(row.unit_price, "unitPrice"),
    lineTotal: numericStringToMinor(row.line_total, "lineTotal"),
  };
}

/**
 * Memetakan baris `public.ar_ledgers` ke DTO buku pembantu piutang.
 * @param {Record<string, any>} row
 */
export function mapArLedgerRowToDto(row) {
  return {
    arLedgerId: Number(row.ar_ledger_id),
    customerId: Number(row.customer_id),
    invoiceId: row.invoice_id !== null ? Number(row.invoice_id) : null,
    transactionType: row.transaction_type,
    transactionDate: row.transaction_date,
    debit: numericStringToMinor(row.debit, "debit"),
    credit: numericStringToMinor(row.credit, "credit"),
    balance: numericStringToMinor(row.balance, "balance"),
    createdAt: toUtcIsoTimestamp(row.created_at),
  };
}

/**
 * Menurunkan status pembayaran ramah-UI (`UNPAID` / `PARTIALLY_PAID` / `PAID` / `OVERDUE` / `WRITTEN_OFF` / `CANCELLED`).
 */
function derivePaymentStatus({ dbStatus, paidAmountBig, remainingBalanceBig, isOverdue }) {
  if (dbStatus === "CANCELLED" || dbStatus === "WRITTEN_OFF" || dbStatus === "PAID") {
    return dbStatus;
  }
  if (remainingBalanceBig <= 0n) {
    return "PAID";
  }
  if (isOverdue || dbStatus === "OVERDUE") {
    return "OVERDUE";
  }
  if (paidAmountBig > 0n || dbStatus === "PARTIALLY_PAID") {
    return "PARTIALLY_PAID";
  }
  return "UNPAID";
}

/**
 * Memetakan satu baris `public.invoices` beserta relasi & agregasi pembayarannya menjadi DTO lengkap.
 * @param {{
 *   invoiceRow: Record<string, any>,
 *   linkedDos?: Array<{ doId: number, doNumber: string }>,
 *   paidAmountBig?: bigint,
 *   creditedAmountBig?: bigint,
 *   arLedgerRows?: Array<Record<string, any>>,
 *   metaOverlay?: Record<string, any> | null,
 *   includeFullDetail?: boolean
 * }} params
 */
export function mapInvoiceToDto({
  invoiceRow,
  linkedDos = [],
  paidAmountBig = 0n,
  creditedAmountBig = 0n,
  arLedgerRows = [],
  metaOverlay = null,
  includeFullDetail = false,
}) {
  const primaryDo = unwrapSingleRelation(invoiceRow.delivery_orders);
  const soRow = unwrapSingleRelation(primaryDo?.sales_orders);
  const customerRow = unwrapSingleRelation(soRow?.customers);
  const rawDetails = Array.isArray(invoiceRow.invoice_details)
    ? invoiceRow.invoice_details
    : [];

  // Kumpulkan seluruh DO yang tertaut (prioritas: linkedDos -> metaOverlay -> primaryDo)
  /** @type {Array<{ doId: number, doNumber: string }>} */
  const effectiveLinkedDos = [];
  const seenDoIds = new Set();

  const pushDo = (doId, doNumber) => {
    if (!doId) return;
    const numId = Number(doId);
    if (seenDoIds.has(numId)) return;
    seenDoIds.add(numId);
    effectiveLinkedDos.push({
      doId: numId,
      doNumber: doNumber ? String(doNumber) : `DO-#${numId}`,
    });
  };

  for (const d of linkedDos) {
    pushDo(d.doId, d.doNumber);
  }
  for (const d of metaOverlay?.linkedDos ?? []) {
    pushDo(d.doId, d.doNumber);
  }
  pushDo(
    invoiceRow.do_id,
    primaryDo?.do_number ?? metaOverlay?.primaryDoNumber ?? null,
  );

  const subtotalMinor = numericStringToMinor(invoiceRow.subtotal, "subtotal");
  const discountTotalMinor = numericStringToMinor(
    invoiceRow.discount_amount,
    "discountAmount",
  );
  const dppMinor = numericStringToMinor(invoiceRow.dpp, "dpp");
  const taxAmountMinor = numericStringToMinor(invoiceRow.ppn, "ppn");
  const grandTotalBig = numericStringToMinorBigInt(
    invoiceRow.total_amount,
    "grandTotal",
  );
  const grandTotalMinor = fromMinorBigIntToSafeInt(grandTotalBig, "grandTotal");

  const rawRemainingBig = grandTotalBig - paidAmountBig - creditedAmountBig;
  const remainingBalanceBig = rawRemainingBig > 0n ? rawRemainingBig : 0n;

  const paidAmountMinor = fromMinorBigIntToSafeInt(paidAmountBig, "paidAmount");
  const creditedAmountMinor = fromMinorBigIntToSafeInt(
    creditedAmountBig,
    "creditedAmount",
  );
  const remainingBalanceMinor = fromMinorBigIntToSafeInt(
    remainingBalanceBig,
    "remainingBalance",
  );

  const taxRateBps =
    invoiceRow.tax_rate_bps !== undefined && invoiceRow.tax_rate_bps !== null
      ? Number(invoiceRow.tax_rate_bps)
      : (metaOverlay?.taxRateBps ?? 1200);

  const dppNilaiLainMinor =
    invoiceRow.dpp_nilai_lain !== undefined && invoiceRow.dpp_nilai_lain !== null
      ? numericStringToMinor(invoiceRow.dpp_nilai_lain, "dppNilaiLain")
      : (metaOverlay?.dppNilaiLainMinor ??
        Math.round((dppMinor * 11) / 12));

  const idTarifPpn =
    invoiceRow.id_tarif_ppn !== undefined && invoiceRow.id_tarif_ppn !== null
      ? Number(invoiceRow.id_tarif_ppn)
      : (metaOverlay?.idTarifPpn ?? null);

  const todayJakarta = getJakartaToday();
  const isOpenStatus =
    invoiceRow.invoice_status === "ISSUED" ||
    invoiceRow.invoice_status === "PARTIALLY_PAID" ||
    invoiceRow.invoice_status === "OVERDUE";
  const isOverdue =
    invoiceRow.invoice_status === "OVERDUE" ||
    (isOpenStatus &&
      remainingBalanceBig > 0n &&
      String(invoiceRow.due_date) < todayJakarta);

  const paymentStatus = derivePaymentStatus({
    dbStatus: invoiceRow.invoice_status,
    paidAmountBig,
    remainingBalanceBig,
    isOverdue,
  });

  const invoiceId = Number(invoiceRow.invoice_id);
  const salesOrderId =
    invoiceRow.so_id !== undefined && invoiceRow.so_id !== null
      ? Number(invoiceRow.so_id)
      : soRow?.so_id !== undefined
        ? Number(soRow.so_id)
        : (metaOverlay?.salesOrderId ?? null);

  const baseDto = {
    id: invoiceId,
    invoiceId,
    invoiceNumber: invoiceRow.invoice_number,
    efakturNumber: invoiceRow.efaktur_number ?? null,
    salesOrderId,
    soId: salesOrderId,
    soNumber: soRow?.so_number ?? metaOverlay?.soNumber ?? null,
    customerId:
      customerRow?.customer_id !== undefined
        ? Number(customerRow.customer_id)
        : soRow?.customer_id !== undefined
          ? Number(soRow.customer_id)
          : (metaOverlay?.customerId ?? null),
    customerName: customerRow?.customer_name ?? metaOverlay?.customerName ?? null,
    primaryDeliveryOrderId: Number(invoiceRow.do_id),
    deliveryOrderIds: effectiveLinkedDos.map((d) => d.doId),
    deliveryOrderNumbers: effectiveLinkedDos.map((d) => d.doNumber),
    invoiceDate: invoiceRow.invoice_date,
    issuedAt:
      toUtcIsoTimestamp(invoiceRow.issued_at) ??
      metaOverlay?.issuedAt ??
      toUtcIsoTimestamp(invoiceRow.created_at),
    dueDate: invoiceRow.due_date,
    isOverdue,
    currency: "IDR",
    subtotal: subtotalMinor,
    discountTotal: discountTotalMinor,
    discountAmount: discountTotalMinor,
    dpp: dppMinor,
    dppKomersial: dppMinor,
    dppNilaiLain: dppNilaiLainMinor,
    idTarifPpn,
    taxRateBps,
    taxRate: formatTaxBpsAsPercent(taxRateBps),
    taxAmount: taxAmountMinor,
    ppn: taxAmountMinor,
    grandTotal: grandTotalMinor,
    totalAmount: grandTotalMinor,
    paidAmount: paidAmountMinor,
    creditedAmount: creditedAmountMinor,
    remainingBalance: remainingBalanceMinor,
    status: invoiceRow.invoice_status,
    invoiceStatus: invoiceRow.invoice_status,
    paymentStatus,
    createdByUserId:
      invoiceRow.created_by ?? metaOverlay?.createdByUserId ?? null,
    notes: invoiceRow.notes ?? metaOverlay?.notes ?? null,
    items: rawDetails.map(mapInvoiceItemRowToDto),
    coreSyncStatus:
      metaOverlay?.coreSyncResult ??
      (invoiceRow.core_sync_meta
        ? invoiceRow.core_sync_meta
        : {
            status: invoiceRow.core_sync_status ?? "DRY_RUN",
          }),
    version: Number(invoiceRow.version),
    createdAt: toUtcIsoTimestamp(invoiceRow.created_at),
    updatedAt: toUtcIsoTimestamp(invoiceRow.updated_at),
  };

  if (!includeFullDetail) {
    return baseDto;
  }

  const mappedArLedgers = (arLedgerRows ?? []).map(mapArLedgerRowToDto);

  return {
    ...baseDto,
    deliveryOrders: effectiveLinkedDos,
    arLedgers: mappedArLedgers,
    arLedgerEntries: mappedArLedgers,
  };
}
