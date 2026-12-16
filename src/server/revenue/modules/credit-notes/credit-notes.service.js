import { randomBytes } from "node:crypto";
import { appendAuditLog } from "../../core-bridge/audit.bridge.js";
import {
  fromMinorBigIntToSafeInt,
  minorToNumericString,
  mulQtyMinor,
  numericStringToMinor,
  numericStringToMinorBigInt,
} from "../../core-bridge/money.bridge.js";
import { getJakartaToday } from "../../lib/dates.js";
import {
  badRequestError,
  conflictError,
  notFoundError,
} from "../../lib/errors.js";
import { validateWithSchema } from "../../lib/validation.js";
import {
  hitungPPNKeluaranMinor,
  resolveTarifDanHitungPPNKeluaran,
} from "@/modules/perpajakan/ppn/ppn.service";
import {
  findInvoiceAndReturnContext,
  findSalesReturnById,
  insertSalesReturnTx,
  issueCreditNoteAtomicTx,
  listCreditNotesRepo,
  listSalesReturnsRepo,
} from "./credit-notes.repository.js";
import {
  createSalesReturnBodySchema,
  issueCreditNoteBodySchema,
} from "./credit-notes.schema.js";

function generateDocNumber(prefix, dateStr) {
  const compact = dateStr.replaceAll("-", "");
  const suffix = randomBytes(3).toString("hex").toUpperCase();
  return `${prefix}-${compact}-${suffix}`;
}

/**
 * Menghitung proporsi DPP Komersial, DPP Nilai Lain (11/12), PPN Keluaran, dan total Credit Note
 * terhadap nilai Invoice asal secara deterministik (`BigInt`).
 */
export function hitungProporsiPajakRetur({
  invoiceSubtotalMinor,
  invoiceDppKomersialMinor,
  invoiceDppNilaiLainMinor,
  invoicePpnMinor,
  invoiceTotalMinor,
  priorCreditedAmountMinor,
  returnedSubtotalMinor,
  tarifBps,
}) {
  if (invoiceSubtotalMinor <= 0 || returnedSubtotalMinor <= 0) {
    throw badRequestError("Nominal dasar invoice/retur tidak valid.", "INVALID_RETURN_AMOUNT");
  }

  const remainingTotalMinor = invoiceTotalMinor - priorCreditedAmountMinor;
  if (remainingTotalMinor <= 0) {
    throw conflictError(
      "Invoice sudah dikreditkan penuh oleh Credit Note sebelumnya.",
      "CREDIT_NOTE_EXCEEDS_INVOICE"
    );
  }

  // Retur penuh sekaligus (100% dari invoice tanpa kredit sebelumnya): gunakan angka tepat invoice asal
  if (priorCreditedAmountMinor === 0 && returnedSubtotalMinor === invoiceSubtotalMinor) {
    return {
      dppKomersialReturMinor: invoiceDppKomersialMinor,
      dppNilaiLainReturMinor: invoiceDppNilaiLainMinor,
      ppnReturMinor: invoicePpnMinor,
      cnAmountMinor: invoiceTotalMinor,
    };
  }

  const invSubBig = BigInt(invoiceSubtotalMinor);
  const retSubBig = BigInt(returnedSubtotalMinor);
  const dppKomersialReturBig =
    (BigInt(invoiceDppKomersialMinor) * retSubBig + invSubBig / BigInt(2)) / invSubBig;

  const hasilPpn = hitungPPNKeluaranMinor({
    dppKomersialMinor: fromMinorBigIntToSafeInt(dppKomersialReturBig, "dppKomersialRetur"),
    tarifBps,
    pembilang: BigInt(11),
    penyebut: BigInt(12),
  });

  if (hasilPpn.grandTotalMinor > remainingTotalMinor) {
    throw badRequestError(
      `Nominal Credit Note (${hasilPpn.grandTotalMinor}) melebihi sisa nilai invoice (${remainingTotalMinor}).`,
      "CREDIT_NOTE_EXCEEDS_INVOICE"
    );
  }

  return {
    dppKomersialReturMinor: hasilPpn.dppKomersialMinor,
    dppNilaiLainReturMinor: hasilPpn.dppNilaiLainMinor,
    ppnReturMinor: hasilPpn.taxAmountMinor,
    cnAmountMinor: hasilPpn.grandTotalMinor,
  };
}

export async function createSalesReturn(rawBody, actor) {
  const input = validateWithSchema(createSalesReturnBodySchema, rawBody);
  const ctx = await findInvoiceAndReturnContext(input.invoiceId);

  if (!ctx.invoiceRow) {
    throw notFoundError(
      `Invoice dengan ID ${input.invoiceId} tidak ditemukan.`,
      "INVOICE_NOT_FOUND"
    );
  }

  if (["DRAFT", "CANCELLED", "WRITTEN_OFF"].includes(ctx.invoiceRow.invoice_status)) {
    throw conflictError(
      `Invoice ${ctx.invoiceRow.invoice_number} berstatus ${ctx.invoiceRow.invoice_status} sehingga tidak dapat diretur.`,
      "INVALID_INVOICE_STATUS"
    );
  }

  const billedQtyByProduct = new Map();
  for (const det of ctx.invoiceDetails) {
    const pid = Number(det.product_id);
    billedQtyByProduct.set(pid, (billedQtyByProduct.get(pid) ?? 0) + Number(det.quantity));
  }

  const priorReturnedQtyByProduct = new Map();
  for (const ret of ctx.existingReturns) {
    for (const det of ret.sales_return_details ?? []) {
      const pid = Number(det.product_id);
      priorReturnedQtyByProduct.set(
        pid,
        (priorReturnedQtyByProduct.get(pid) ?? 0) + Number(det.quantity)
      );
    }
  }

  for (const item of input.items) {
    const billed = billedQtyByProduct.get(item.productId) ?? 0;
    if (billed <= 0) {
      throw badRequestError(
        `Produk #${item.productId} tidak terdapat pada Invoice #${input.invoiceId}.`,
        "RETURN_PRODUCT_NOT_IN_INVOICE"
      );
    }
    const priorReturned = priorReturnedQtyByProduct.get(item.productId) ?? 0;
    if (priorReturned + item.quantity > billed) {
      throw badRequestError(
        `Kuantitas retur produk #${item.productId} (${priorReturned + item.quantity}) melebihi kuantitas invoice (${billed}).`,
        "RETURN_QTY_EXCEEDS_INVOICE"
      );
    }
  }

  const returnDate = input.returnDate ?? getJakartaToday();
  const returnNumber = generateDocNumber("RET", returnDate);

  const created = await insertSalesReturnTx({
    returnNumber,
    soId: ctx.invoiceRow.so_id,
    invoiceId: ctx.invoiceRow.invoice_id,
    doId: ctx.invoiceRow.do_id,
    returnDate,
    returnReason: input.returnReason,
    checkedBy: actor.userId,
    items: input.items,
  });

  await appendAuditLog({
    actor,
    action: "SALES_RETURN_CREATED",
    entityType: "sales_returns",
    entityId: created.return_id,
    before: null,
    after: created,
  });

  return created;
}

export async function issueCreditNote(rawBody, actor, idempotencyKey = null) {
  const input = validateWithSchema(issueCreditNoteBodySchema, rawBody);
  const retRow = await findSalesReturnById(input.returnId);

  if (!retRow) {
    throw notFoundError(
      `Sales Return dengan ID ${input.returnId} tidak ditemukan.`,
      "SALES_RETURN_NOT_FOUND"
    );
  }

  const existingCn = Array.isArray(retRow.credit_notes)
    ? retRow.credit_notes[0]
    : retRow.credit_notes;
  if (existingCn) {
    throw conflictError(
      `Credit Note ${existingCn.cn_number} sudah diterbitkan untuk Sales Return #${input.returnId}.`,
      "CREDIT_NOTE_ALREADY_EXISTS"
    );
  }

  const ctx = await findInvoiceAndReturnContext(retRow.invoice_id);
  if (!ctx.invoiceRow) {
    throw notFoundError(
      `Invoice asal #${retRow.invoice_id} tidak ditemukan.`,
      "INVOICE_NOT_FOUND"
    );
  }

  const priceByProduct = new Map();
  for (const det of ctx.invoiceDetails) {
    priceByProduct.set(
      Number(det.product_id),
      numericStringToMinor(det.unit_price, "unitPrice")
    );
  }

  let returnedSubtotalMinor = 0;
  for (const det of retRow.sales_return_details ?? []) {
    const unitPriceMinor = priceByProduct.get(Number(det.product_id)) ?? 0;
    returnedSubtotalMinor += mulQtyMinor(unitPriceMinor, Number(det.quantity));
  }

  const invoiceSubtotalMinor = numericStringToMinor(ctx.invoiceRow.subtotal, "subtotal");
  const invoiceDppKomersialMinor = numericStringToMinor(ctx.invoiceRow.dpp, "dpp");
  const invoiceDppNilaiLainMinor =
    ctx.invoiceRow.dpp_nilai_lain !== null && ctx.invoiceRow.dpp_nilai_lain !== undefined
      ? numericStringToMinor(ctx.invoiceRow.dpp_nilai_lain, "dppNilaiLain")
      : Math.round((invoiceDppKomersialMinor * 11) / 12);
  const invoicePpnMinor = numericStringToMinor(ctx.invoiceRow.ppn, "ppn");
  const invoiceTotalMinor = numericStringToMinor(ctx.invoiceRow.total_amount, "totalAmount");

  let priorCreditedBig = BigInt(0);
  for (const cn of ctx.existingCreditNotes) {
    priorCreditedBig += numericStringToMinorBigInt(cn.cn_amount, "priorCnAmount");
  }
  const priorCreditedAmountMinor = fromMinorBigIntToSafeInt(
    priorCreditedBig,
    "priorCredited"
  );

  const cnDate = input.cnDate ?? getJakartaToday();
  const tarifInfo = await resolveTarifDanHitungPPNKeluaran({
    invoiceDate: ctx.invoiceRow.invoice_date ?? cnDate,
    dppKomersialMinor: invoiceDppKomersialMinor,
  });

  const tarifBps =
    ctx.invoiceRow.tax_rate_bps !== null && ctx.invoiceRow.tax_rate_bps !== undefined
      ? Number(ctx.invoiceRow.tax_rate_bps)
      : tarifInfo.tarifBps;
  const idTarif =
    ctx.invoiceRow.id_tarif_ppn !== null && ctx.invoiceRow.id_tarif_ppn !== undefined
      ? Number(ctx.invoiceRow.id_tarif_ppn)
      : tarifInfo.idTarifPpn;

  const proporsi = hitungProporsiPajakRetur({
    invoiceSubtotalMinor,
    invoiceDppKomersialMinor,
    invoiceDppNilaiLainMinor,
    invoicePpnMinor,
    invoiceTotalMinor,
    priorCreditedAmountMinor,
    returnedSubtotalMinor,
    tarifBps,
  });

  const cnNumber = input.cnNumber ?? generateDocNumber("CN", cnDate);
  const alasan = input.alasan ?? retRow.return_reason ?? "Retur penjualan";

  const issued = await issueCreditNoteAtomicTx({
    returnId: retRow.return_id,
    invoiceId: ctx.invoiceRow.invoice_id,
    cnNumber,
    cnDate,
    cnAmountNumeric: minorToNumericString(proporsi.cnAmountMinor, "cnAmount"),
    issuedBy: actor.userId,
    idTarif,
    dppKomersialReturNumeric: minorToNumericString(
      proporsi.dppKomersialReturMinor,
      "dppKomersialRetur"
    ),
    dppNilaiLainReturNumeric: minorToNumericString(
      proporsi.dppNilaiLainReturMinor,
      "dppNilaiLainRetur"
    ),
    ppnReturNumeric: minorToNumericString(proporsi.ppnReturMinor, "ppnRetur"),
    alasan,
  });

  const result = {
    ...issued,
    dppKomersialRetur: proporsi.dppKomersialReturMinor,
    dppNilaiLainRetur: proporsi.dppNilaiLainReturMinor,
    ppnRetur: proporsi.ppnReturMinor,
    cnAmount: proporsi.cnAmountMinor,
  };

  await appendAuditLog({
    actor,
    action: "CREDIT_NOTE_ISSUED",
    entityType: "credit_notes",
    entityId: issued.cn_id,
    before: null,
    after: result,
    metadata: { idempotencyKey },
  });

  return result;
}

export async function listCreditNotes(searchParams) {
  const invoiceId = searchParams?.get("invoiceId") ?? undefined;
  return listCreditNotesRepo({ invoiceId });
}

export async function listSalesReturns(searchParams) {
  const invoiceId = searchParams?.get("invoiceId") ?? undefined;
  return listSalesReturnsRepo({ invoiceId });
}
