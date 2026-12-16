/**
 * Adapter Terisolasi Sinkronisasi Core `transaksi` & Perpajakan (`perhitungan_pajak`)
 *
 * Memenuhi kontrak integrasi antar-siklus:
 * - `REVENUE_CORE_SYNC_MODE="dry-run"` (default): membangun & mengembalikan payload terstruktur
 *   siap petakan ke `transaksi` (`siklus = 'pendapatan'`) dan `perhitungan_pajak` (`PPN_KELUARAN`),
 *   sekaligus mem-posting preview jurnal GL seimbang ke `journal.bridge.js` saat stub mode aktif.
 * - `REVENUE_CORE_SYNC_MODE="disabled"`: melewati sinkronisasi secara eksplisit.
 * - `REVENUE_CORE_SYNC_MODE="active"`: mencoba menulis ke tabel `transaksi` & `perhitungan_pajak`
 *   secara non-blocking (tidak menggagalkan penerbitan Invoice jika tabel Core belum di-merge).
 * - `REVENUE_CORE_SYNC_MODE="strict"`: mode blocking penuh saat integrasi final.
 */

import { postJournal } from "../core-bridge/journal.bridge.js";
import { minorToNumericString } from "../core-bridge/money.bridge.js";
import { getSupabaseAdmin } from "../infra/supabase-admin.js";
import { mapDatabaseError } from "../lib/errors.js";

const VALID_SYNC_MODES = new Set(["dry-run", "disabled", "active", "strict"]);

export function resolveCoreSyncMode() {
  const raw = (process.env.REVENUE_CORE_SYNC_MODE ?? "dry-run")
    .trim()
    .toLowerCase();
  return VALID_SYNC_MODES.has(raw) ? raw : "dry-run";
}

function isMissingCoreTableError(err) {
  if (!err) return false;
  const code = String(err.code ?? "");
  const msg = String(err.message ?? "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("relation") ||
    msg.includes("schema cache") ||
    msg.includes("could not find the table")
  );
}

/**
 * Membangun payload kanonik untuk tabel `transaksi` dan `perhitungan_pajak` tanpa floating-point.
 * @param {Record<string, any>} invoiceDto
 */
export function buildCoreTransactionAndTaxPayload(invoiceDto) {
  const dppKomersialMinor = invoiceDto.dppKomersial ?? invoiceDto.dpp;
  const dppNilaiLainMinor =
    invoiceDto.dppNilaiLain ?? Math.round((dppKomersialMinor * 11) / 12);

  const transaksiPayload = {
    siklus: "pendapatan",
    jenis_transaksi: "CUSTOMER_INVOICE",
    referensi_eksternal_id: String(invoiceDto.id),
    nomor_dokumen: invoiceDto.invoiceNumber,
    tanggal_transaksi: invoiceDto.invoiceDate,
    jatuh_tempo: invoiceDto.dueDate,
    customer_id: invoiceDto.customerId,
    customer_name: invoiceDto.customerName,
    sales_order_id: invoiceDto.salesOrderId,
    delivery_order_ids: invoiceDto.deliveryOrderIds,
    mata_uang: "IDR",
    subtotal_minor: invoiceDto.subtotal,
    diskon_minor: invoiceDto.discountTotal,
    dpp_minor: dppKomersialMinor,
    dpp_nilai_lain_minor: dppNilaiLainMinor,
    ppn_minor: invoiceDto.taxAmount,
    total_minor: invoiceDto.grandTotal,
    subtotal_numeric: minorToNumericString(invoiceDto.subtotal, "subtotal"),
    diskon_numeric: minorToNumericString(
      invoiceDto.discountTotal,
      "discountTotal",
    ),
    dpp_numeric: minorToNumericString(dppKomersialMinor, "dpp"),
    dpp_nilai_lain_numeric: minorToNumericString(
      dppNilaiLainMinor,
      "dppNilaiLain",
    ),
    ppn_numeric: minorToNumericString(invoiceDto.taxAmount, "taxAmount"),
    total_numeric: minorToNumericString(invoiceDto.grandTotal, "grandTotal"),
    status_pembayaran: "UNPAID",
    created_by: invoiceDto.createdByUserId,
  };

  const perhitunganPajakPayload = {
    siklus: "pendapatan",
    id_invoice: invoiceDto.invoiceId ?? invoiceDto.id,
    id_jenis_pajak: 1,
    id_tarif: invoiceDto.idTarifPpn ?? 1,
    jenis_pajak: "PPN_KELUARAN",
    referensi_dokumen: invoiceDto.invoiceNumber,
    efaktur_number: invoiceDto.efakturNumber ?? null,
    tanggal_pajak: invoiceDto.invoiceDate,
    tarif_bps: invoiceDto.taxRateBps,
    tarif_persen: invoiceDto.taxRate,
    dpp_komersial_minor: dppKomersialMinor,
    dpp_minor: dppNilaiLainMinor,
    nilai_pajak_minor: invoiceDto.taxAmount,
    dpp_komersial_numeric: minorToNumericString(dppKomersialMinor, "dpp"),
    dpp_numeric: minorToNumericString(dppNilaiLainMinor, "dppNilaiLain"),
    nilai_pajak_numeric: minorToNumericString(
      invoiceDto.taxAmount,
      "taxAmount",
    ),
  };

  const journalLines = [
    {
      accountCode: "1102-PIUTANG-USAHA",
      description: `Piutang Usaha ${invoiceDto.invoiceNumber}`,
      debitMinor: invoiceDto.grandTotal,
      creditMinor: 0,
    },
    ...(invoiceDto.dpp > 0
      ? [
          {
            accountCode: "4101-PENDAPATAN-PENJUALAN",
            description: `Pendapatan Penjualan Bersih ${invoiceDto.invoiceNumber}`,
            debitMinor: 0,
            creditMinor: invoiceDto.dpp,
          },
        ]
      : []),
    ...(invoiceDto.taxAmount > 0
      ? [
          {
            accountCode: "2105-PPN-KELUARAN",
            description: `PPN Keluaran ${invoiceDto.invoiceNumber}`,
            debitMinor: 0,
            creditMinor: invoiceDto.taxAmount,
          },
        ]
      : []),
  ];

  return {
    transaksi: transaksiPayload,
    perhitungan_pajak: perhitunganPajakPayload,
    glJournalPreview: journalLines,
  };
}

/**
 * Interface standar sinkronisasi Invoice ke modul Core `transaksi` & `perhitungan_pajak`.
 * @param {Record<string, any>} invoiceDto
 * @param {{
 *   actor?: { userId: string, role: string },
 *   idempotencyKey?: string | null
 * }} [context]
 */
export async function syncInvoiceToCoreTransaction(invoiceDto, context = {}) {
  const mode = resolveCoreSyncMode();

  if (mode === "disabled") {
    return {
      mode: "disabled",
      status: "DISABLED",
      synced: false,
      journalId: null,
      targetTables: ["transaksi", "perhitungan_pajak"],
      payload: null,
    };
  }

  const structuredPayload = buildCoreTransactionAndTaxPayload(invoiceDto);

  // Posting jurnal GL double-entry ke journal.bridge.js bila mode stub aktif & nilai > 0
  let stubJournalId = null;
  if (
    process.env.REVENUE_USE_CORE_STUBS === "true" &&
    invoiceDto.grandTotal > 0 &&
    structuredPayload.glJournalPreview.length >= 2 &&
    context.actor
  ) {
    const posted = await postJournal({
      referenceType: "CUSTOMER_INVOICE",
      referenceId: invoiceDto.id,
      referenceNumber: invoiceDto.invoiceNumber,
      journalDate: invoiceDto.invoiceDate,
      description: `Penerbitan Faktur Penjualan ${invoiceDto.invoiceNumber}`,
      lines: structuredPayload.glJournalPreview,
      actor: context.actor,
      idempotencyKey: context.idempotencyKey ?? null,
    });
    stubJournalId = posted.journalId;
  }

  if (mode === "dry-run") {
    return {
      mode: "dry-run",
      status: "DRY_RUN",
      synced: false,
      journalId: stubJournalId,
      targetTables: ["transaksi", "perhitungan_pajak"],
      payload: structuredPayload,
    };
  }

  // Mode "active" (non-blocking) atau "strict" (blocking)
  try {
    const supabase = getSupabaseAdmin();
    const invoiceId = Number(structuredPayload.perhitungan_pajak.id_invoice);
    const deskripsiTrx = `Customer Invoice ${structuredPayload.transaksi.nomor_dokumen} (${structuredPayload.transaksi.customer_name ?? "-"})`;
    const keteranganPajak = `PPN Keluaran ${structuredPayload.perhitungan_pajak.referensi_dokumen} (Tarif ${structuredPayload.perhitungan_pajak.tarif_persen}%)`;

    // Utamakan RPC atomik rev_sync_invoice_tax_tx (transaksi + perhitungan_pajak dalam satu transaksi)
    const rpcRes = await supabase.rpc("rev_sync_invoice_tax_tx", {
      p_id_invoice: invoiceId,
      p_id_jenis_pajak: structuredPayload.perhitungan_pajak.id_jenis_pajak,
      p_id_tarif: structuredPayload.perhitungan_pajak.id_tarif,
      p_tanggal: structuredPayload.perhitungan_pajak.tanggal_pajak,
      p_deskripsi: deskripsiTrx,
      p_nilai_transaksi: structuredPayload.transaksi.total_numeric,
      p_dpp_komersial: structuredPayload.perhitungan_pajak.dpp_komersial_numeric,
      p_dpp_nilai_lain: structuredPayload.perhitungan_pajak.dpp_numeric,
      p_jumlah_pajak: structuredPayload.perhitungan_pajak.nilai_pajak_numeric,
      p_keterangan: keteranganPajak,
    });

    if (!rpcRes.error) {
      const rpcStatus = rpcRes.data?.status ?? "SYNCED";
      return {
        mode,
        status: rpcStatus,
        synced: true,
        journalId: stubJournalId,
        coreTransactionRecord: rpcRes.data ?? null,
        targetTables: ["transaksi", "perhitungan_pajak"],
        payload: structuredPayload,
      };
    }

    const isRpcMissing =
      String(rpcRes.error.code ?? "") === "PGRST202" ||
      String(rpcRes.error.message ?? "").toLowerCase().includes("rev_sync_invoice_tax_tx");
    if (!isRpcMissing) {
      throw rpcRes.error;
    }

    // Fallback idempoten bila RPC rev_sync_invoice_tax_tx belum diterapkan (pra-migration 018)
    const { data: existingTax, error: existingTaxErr } = await supabase
      .from("perhitungan_pajak")
      .select("id_perhitungan, id_transaksi, status_perhitungan")
      .eq("id_invoice", invoiceId)
      .eq("id_jenis_pajak", 1)
      .eq("status_perhitungan", "Calculated")
      .maybeSingle();

    if (existingTaxErr) throw existingTaxErr;
    if (existingTax) {
      return {
        mode,
        status: "ALREADY_SYNCED",
        synced: true,
        journalId: stubJournalId,
        coreTransactionRecord: existingTax,
        targetTables: ["transaksi", "perhitungan_pajak"],
        payload: structuredPayload,
      };
    }

    const { data: trxRow, error: trxErr } = await supabase
      .from("transaksi")
      .insert({
        siklus: structuredPayload.transaksi.siklus,
        jenis_transaksi: structuredPayload.transaksi.jenis_transaksi,
        tanggal_transaksi: structuredPayload.transaksi.tanggal_transaksi,
        deskripsi: deskripsiTrx,
        nilai_transaksi: structuredPayload.transaksi.total_numeric,
        status_transaksi: "Posted",
      })
      .select("*")
      .maybeSingle();

    if (trxErr) throw trxErr;

    const { error: taxErr } = await supabase.from("perhitungan_pajak").insert({
      id_transaksi: trxRow?.id_transaksi ?? null,
      id_invoice: invoiceId,
      id_jenis_pajak: structuredPayload.perhitungan_pajak.id_jenis_pajak,
      id_tarif: structuredPayload.perhitungan_pajak.id_tarif,
      dpp_komersial: structuredPayload.perhitungan_pajak.dpp_komersial_numeric,
      dasar_pengenaan_pajak: structuredPayload.perhitungan_pajak.dpp_numeric,
      jumlah_pajak: structuredPayload.perhitungan_pajak.nilai_pajak_numeric,
      tanggal_perhitungan: structuredPayload.perhitungan_pajak.tanggal_pajak,
      status_perhitungan: "Calculated",
      keterangan: keteranganPajak,
    });

    if (taxErr) throw taxErr;

    return {
      mode,
      status: "SYNCED",
      synced: true,
      journalId: stubJournalId,
      coreTransactionRecord: trxRow ?? null,
      targetTables: ["transaksi", "perhitungan_pajak"],
      payload: structuredPayload,
    };
  } catch (err) {
    if (mode !== "strict" && isMissingCoreTableError(err)) {
      return {
        mode,
        status: "DEFERRED_CORE_TABLE_NOT_MERGED",
        synced: false,
        journalId: stubJournalId,
        targetTables: ["transaksi", "perhitungan_pajak"],
        payload: structuredPayload,
      };
    }

    if (mode !== "strict") {
      console.warn(
        "[revenue-core-sync] Non-blocking sync warning:",
        err?.message ?? err,
      );
      return {
        mode,
        status: "FAILED_NON_BLOCKING",
        synced: false,
        reason: String(err?.message ?? "Core sync failed"),
        journalId: stubJournalId,
        targetTables: ["transaksi", "perhitungan_pajak"],
        payload: structuredPayload,
      };
    }

    throw mapDatabaseError(err);
  }
}

/**
 * Interface standar sinkronisasi Penerimaan Kas (`Cash Receipt`) ke jurnal GL (`journal.bridge.js`)
 * & lapisan Core `transaksi` (`siklus = 'pendapatan'`, non-blocking / `dry-run` default).
 *
 * @param {Record<string, any>} receiptDto
 * @param {{
 *   actor?: { userId: string, role: string },
 *   idempotencyKey?: string | null
 * }} [context]
 */
export async function syncCashReceiptToCoreTransaction(
  receiptDto,
  context = {},
) {
  const mode = resolveCoreSyncMode();

  if (mode === "disabled") {
    return {
      mode: "disabled",
      status: "DISABLED",
      synced: false,
      journalId: null,
      targetTables: ["transaksi"],
      payload: null,
    };
  }

  const totalNumeric = minorToNumericString(
    receiptDto.totalAmount,
    "totalAmount",
  );
  const journalLines = [
    {
      accountCode: "1101-KAS-BANK",
      description: `Penerimaan Kas/Bank ${receiptDto.receiptNumber}`,
      debitMinor: receiptDto.totalAmount,
      creditMinor: 0,
    },
    {
      accountCode: "1102-PIUTANG-USAHA",
      description: `Pelunasan Piutang Usaha ${receiptDto.receiptNumber}`,
      debitMinor: 0,
      creditMinor: receiptDto.totalAmount,
    },
  ];

  const structuredPayload = {
    transaksi: {
      siklus: "pendapatan",
      jenis_transaksi: "PENERIMAAN_KAS_PELANGGAN",
      nomor_dokumen: receiptDto.receiptNumber,
      tanggal_transaksi: receiptDto.receiptDate,
      customer_id: receiptDto.customerId,
      customer_name: receiptDto.customerName,
      total_minor: receiptDto.totalAmount,
      total_numeric: totalNumeric,
    },
    glJournalPreview: journalLines,
  };

  let stubJournalId = null;
  if (
    process.env.REVENUE_USE_CORE_STUBS === "true" &&
    receiptDto.totalAmount > 0 &&
    context.actor
  ) {
    const posted = await postJournal({
      referenceType: "CASH_RECEIPT",
      referenceId: receiptDto.id,
      referenceNumber: receiptDto.receiptNumber,
      journalDate: receiptDto.receiptDate,
      description: `Penerimaan Kas Pelanggan ${receiptDto.receiptNumber}`,
      lines: journalLines,
      actor: context.actor,
      idempotencyKey: context.idempotencyKey ?? null,
    });
    stubJournalId = posted.journalId;
  }

  if (mode === "dry-run") {
    return {
      mode: "dry-run",
      status: "DRY_RUN",
      synced: false,
      journalId: stubJournalId,
      targetTables: ["transaksi"],
      payload: structuredPayload,
    };
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: trxRow, error: trxErr } = await supabase
      .from("transaksi")
      .insert({
        siklus: structuredPayload.transaksi.siklus,
        jenis_transaksi: structuredPayload.transaksi.jenis_transaksi,
        nomor_dokumen: structuredPayload.transaksi.nomor_dokumen,
        tanggal_transaksi: structuredPayload.transaksi.tanggal_transaksi,
        total_nominal: structuredPayload.transaksi.total_numeric,
      })
      .select("*")
      .maybeSingle();

    if (trxErr) throw trxErr;

    return {
      mode,
      status: "SYNCED",
      synced: true,
      journalId: stubJournalId,
      coreTransactionRecord: trxRow ?? null,
      targetTables: ["transaksi"],
      payload: structuredPayload,
    };
  } catch (err) {
    if (mode !== "strict" && isMissingCoreTableError(err)) {
      return {
        mode,
        status: "DEFERRED_CORE_TABLE_NOT_MERGED",
        synced: false,
        journalId: stubJournalId,
        targetTables: ["transaksi"],
        payload: structuredPayload,
      };
    }

    if (mode !== "strict") {
      return {
        mode,
        status: "FAILED_NON_BLOCKING",
        synced: false,
        reason: String(err?.message ?? "Core sync failed"),
        journalId: stubJournalId,
        targetTables: ["transaksi"],
        payload: structuredPayload,
      };
    }

    throw mapDatabaseError(err);
  }
}
