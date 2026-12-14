import { z } from "zod";
import {
  createPembayaranPPNAtomic,
  findAdjustmentsPPNKeluaran,
  findInvoicesForLaporanPPNKeluaran,
  findPembayaranPPN,
  findPerhitunganPajakByInvoiceId,
  findTarifPPNKeluaranAktif,
  insertPerhitunganPajakRetur,
  lunasiPembayaranPPNAtomic,
  updateStatusPerhitunganPajakById,
  type PembayaranPPNRow,
  type TarifPPNRow,
} from "./ppn.repository";
// Struktur input pembayaran PPN identik dengan pembayaran PPh 21.
import {
  createPembayaranPPh21Schema as createPembayaranPPNSchema,
  updatePembayaranPPh21Schema as updatePembayaranPPNSchema,
} from "@/modules/perpajakan/pph21/pph21.schema";

export const laporanPPNQuerySchema = z.object({
  tahun_periode: z.number().int().min(2000).max(2100).optional(),
  bulan_periode: z.number().int().min(1).max(12).optional(),
});

export function parseRasioDppDariMaster(
  dasarPengenaanPajak: string | null | undefined
): { pembilang: bigint; penyebut: bigint; skema: "DPP_NILAI_LAIN_11_12" | "DPP_PENUH" } {
  const norm = (dasarPengenaanPajak ?? "").toLowerCase();
  if (norm.includes("11/12")) {
    return {
      pembilang: BigInt(11),
      penyebut: BigInt(12),
      skema: "DPP_NILAI_LAIN_11_12",
    };
  }
  return {
    pembilang: BigInt(1),
    penyebut: BigInt(1),
    skema: "DPP_PENUH",
  };
}

export function persentaseToBps(persentaseTarif: number): number {
  if (!Number.isFinite(persentaseTarif) || persentaseTarif < 0 || persentaseTarif > 100) {
    throw new Error(`Persentase tarif PPN tidak valid: ${persentaseTarif}`);
  }
  return Math.round(persentaseTarif * 100);
}

/**
 * Menghitung DPP Nilai Lain, PPN Keluaran, dan Total Invoice secara deterministik
 * menggunakan `BigInt` minor units (sen, 1 IDR = 100 minor) dengan pembulatan half-up.
 */
export function hitungPPNKeluaranMinor(params: {
  dppKomersialMinor: number;
  tarifBps: number;
  pembilang?: bigint;
  penyebut?: bigint;
}) {
  const {
    dppKomersialMinor,
    tarifBps,
    pembilang = BigInt(11),
    penyebut = BigInt(12),
  } = params;

  if (!Number.isSafeInteger(dppKomersialMinor) || dppKomersialMinor < 0) {
    throw new Error("DPP komersial tidak valid.");
  }
  if (!Number.isSafeInteger(tarifBps) || tarifBps < 0 || tarifBps > 10000) {
    throw new Error("Tarif PPN (BPS) tidak valid.");
  }

  const dppKomersialBig = BigInt(dppKomersialMinor);
  const dppNilaiLainBig =
    pembilang === penyebut
      ? dppKomersialBig
      : (dppKomersialBig * pembilang + penyebut / BigInt(2)) / penyebut;

  const ppnBig =
    (dppNilaiLainBig * BigInt(tarifBps) + BigInt(5000)) / BigInt(10000);
  const grandTotalBig = dppKomersialBig + ppnBig;

  return {
    dppKomersialMinor,
    dppNilaiLainMinor: Number(dppNilaiLainBig),
    taxAmountMinor: Number(ppnBig),
    grandTotalMinor: Number(grandTotalBig),
  };
}

export async function resolveTarifDanHitungPPNKeluaran(params: {
  invoiceDate: string;
  dppKomersialMinor: number;
  lookupTarifFn?: (tanggal: string) => Promise<TarifPPNRow>;
}) {
  const lookupFn = params.lookupTarifFn ?? findTarifPPNKeluaranAktif;
  const tarif = await lookupFn(params.invoiceDate);
  const tarifBps = persentaseToBps(tarif.persentase_tarif);
  const rasio = parseRasioDppDariMaster(tarif.dasar_pengenaan_pajak);

  const hasil = hitungPPNKeluaranMinor({
    dppKomersialMinor: params.dppKomersialMinor,
    tarifBps,
    pembilang: rasio.pembilang,
    penyebut: rasio.penyebut,
  });

  return {
    ...hasil,
    idTarifPpn: tarif.id_tarif,
    tarifPersen: tarif.persentase_tarif,
    tarifBps,
    skemaDpp: rasio.skema,
    dasarPengenaanPajakKeterangan: tarif.dasar_pengenaan_pajak,
  };
}

/**
 * Pembatalan invoice tidak menghapus riwayat pajak; status perhitungan pajak
 * diubah menjadi `Cancelled` agar tetap dapat diaudit.
 */
export async function cancelPPNKeluaranForInvoice(params: {
  invoiceId: number;
  alasan: string;
}) {
  const rows = await findPerhitunganPajakByInvoiceId(params.invoiceId);
  const activeRows = rows.filter(
    (r) => String(r.status_perhitungan) === "Calculated"
  );

  const updated = [];
  for (const row of activeRows) {
    const res = await updateStatusPerhitunganPajakById(
      Number(row.id_perhitungan),
      "Cancelled",
      `Dibatalkan: ${params.alasan}`
    );
    updated.push(res);
  }
  return updated;
}

/**
 * Retur penjualan / Credit Note mencatat baris penyesuaian negatif (`Adjustment`)
 * pada `perhitungan_pajak` tanpa menghapus riwayat faktur awal.
 */
export async function recordPPNKeluaranRetur(params: {
  invoiceId: number;
  creditNoteId: number;
  dppKomersialRetur: number;
  tanggalRetur: string;
  alasan: string;
  lookupTarifFn?: (tanggal: string) => Promise<TarifPPNRow>;
}) {
  if (!Number.isFinite(params.dppKomersialRetur) || params.dppKomersialRetur <= 0) {
    throw new Error("Nominal DPP komersial retur harus lebih dari 0.");
  }

  const existing = await findPerhitunganPajakByInvoiceId(params.invoiceId);
  if (existing.some((r) => Number(r.id_credit_note) === params.creditNoteId)) {
    throw new Error(
      `Koreksi PPN Keluaran untuk Credit Note #${params.creditNoteId} sudah tercatat.`
    );
  }

  const lookupFn = params.lookupTarifFn ?? findTarifPPNKeluaranAktif;
  const tarif = await lookupFn(params.tanggalRetur);
  const tarifBps = persentaseToBps(tarif.persentase_tarif);
  const rasio = parseRasioDppDariMaster(tarif.dasar_pengenaan_pajak);

  const dppKomersialMinor = Math.round(params.dppKomersialRetur * 100);
  const hasil = hitungPPNKeluaranMinor({
    dppKomersialMinor,
    tarifBps,
    pembilang: rasio.pembilang,
    penyebut: rasio.penyebut,
  });

  return insertPerhitunganPajakRetur({
    id_invoice: params.invoiceId,
    id_credit_note: params.creditNoteId,
    id_tarif: tarif.id_tarif,
    dpp_komersial: -(hasil.dppKomersialMinor / 100),
    dasar_pengenaan_pajak: -(hasil.dppNilaiLainMinor / 100),
    jumlah_pajak: -(hasil.taxAmountMinor / 100),
    tanggal_perhitungan: params.tanggalRetur,
    keterangan: `Retur/Credit Note #${params.creditNoteId}: ${params.alasan}`,
  });
}

export async function getLaporanPPNKeluaran(filters?: {
  tahun_periode?: number;
  bulan_periode?: number;
}) {
  const parsed = laporanPPNQuerySchema.parse(filters ?? {});
  const [invoiceRows, adjustmentRows, paymentRows] = await Promise.all([
    findInvoicesForLaporanPPNKeluaran(parsed),
    findAdjustmentsPPNKeluaran(parsed),
    findPembayaranPPNUntukLaporan(parsed),
  ]);

  const periodeMap = new Map<
    string,
    {
      tahun_periode: number;
      bulan_periode: number;
      total_dpp_komersial: number;
      total_dpp_nilai_lain: number;
      total_ppn_keluaran: number;
      total_ppn_koreksi_retur: number;
      total_ppn_disetor: number;
      jumlah_invoice_aktif: number;
      daftar_pembayaran: PembayaranPPNRow[];
      daftar_invoice: Array<{
        invoice_id: number;
        invoice_number: string;
        invoice_date: string;
        customer_name: string | null;
        subtotal: number;
        discount_amount: number;
        dpp_komersial: number;
        dpp_nilai_lain: number;
        tarif_persen: number;
        ppn: number;
        total_amount: number;
        invoice_status: string;
        core_sync_status: string;
        efaktur_number: string | null;
      }>;
    }
  >();

  const getOrCreate = (tahun: number, bulan: number) => {
    const key = `${tahun}-${String(bulan).padStart(2, "0")}`;
    let entry = periodeMap.get(key);
    if (!entry) {
      entry = {
        tahun_periode: tahun,
        bulan_periode: bulan,
        total_dpp_komersial: 0,
        total_dpp_nilai_lain: 0,
        total_ppn_keluaran: 0,
        total_ppn_koreksi_retur: 0,
        total_ppn_disetor: 0,
        jumlah_invoice_aktif: 0,
        daftar_pembayaran: [],
        daftar_invoice: [],
      };
      periodeMap.set(key, entry);
    }
    return entry;
  };

  for (const inv of invoiceRows) {
    const [yStr, mStr] = String(inv.invoice_date ?? "").split("-");
    const tahun = Number(yStr);
    const bulan = Number(mStr);
    if (!tahun || !bulan) continue;

    const entry = getOrCreate(tahun, bulan);
    const dppKomersial = Number(inv.dpp ?? 0);
    const dppNilaiLain =
      inv.dpp_nilai_lain !== null && inv.dpp_nilai_lain !== undefined
        ? Number(inv.dpp_nilai_lain)
        : Math.round((dppKomersial * 11) / 12);
    const ppn = Number(inv.ppn ?? 0);
    const soRel = Array.isArray(inv.sales_orders)
      ? inv.sales_orders[0]
      : inv.sales_orders;
    const custRel = Array.isArray(soRel?.customers)
      ? soRel.customers[0]
      : soRel?.customers;

    entry.daftar_invoice.push({
      invoice_id: Number(inv.invoice_id),
      invoice_number: String(inv.invoice_number),
      invoice_date: String(inv.invoice_date),
      customer_name: custRel?.customer_name ?? null,
      subtotal: Number(inv.subtotal ?? 0),
      discount_amount: Number(inv.discount_amount ?? 0),
      dpp_komersial: dppKomersial,
      dpp_nilai_lain: dppNilaiLain,
      tarif_persen: Number(inv.tax_rate_bps ?? 0) / 100,
      ppn,
      total_amount: Number(inv.total_amount ?? 0),
      invoice_status: String(inv.invoice_status),
      core_sync_status: String(inv.core_sync_status ?? "DRY_RUN"),
      efaktur_number: inv.efaktur_number ?? null,
    });

    if (inv.invoice_status !== "CANCELLED") {
      entry.total_dpp_komersial += dppKomersial;
      entry.total_dpp_nilai_lain += dppNilaiLain;
      entry.total_ppn_keluaran += ppn;
      entry.jumlah_invoice_aktif += 1;
    }
  }

  for (const adj of adjustmentRows) {
    const [yStr, mStr] = String(adj.tanggal_perhitungan ?? "").split("-");
    const tahun = Number(yStr);
    const bulan = Number(mStr);
    if (!tahun || !bulan) continue;

    const entry = getOrCreate(tahun, bulan);
    entry.total_ppn_koreksi_retur += Number(adj.jumlah_pajak ?? 0);
  }

  for (const pay of paymentRows) {
    const entry = getOrCreate(pay.tahun_periode, pay.bulan_periode);
    entry.daftar_pembayaran.push(pay);
    if (pay.status === "SUDAH_DIBAYAR") {
      entry.total_ppn_disetor += Number(pay.nominal_pembayaran ?? 0);
    }
  }

  const rekap_periode = Array.from(periodeMap.values())
    .sort(
      (a, b) =>
        b.tahun_periode - a.tahun_periode || b.bulan_periode - a.bulan_periode
    )
    .map((item) => {
      const neto_ppn_keluaran = item.total_ppn_keluaran + item.total_ppn_koreksi_retur;
      const sisa_belum_disetor = Math.max(
        0,
        Math.max(0, neto_ppn_keluaran) - item.total_ppn_disetor
      );
      const status_setoran =
        neto_ppn_keluaran <= 0 && item.total_ppn_disetor === 0
          ? ("NIHIL" as const)
          : sisa_belum_disetor === 0
          ? ("LUNAS" as const)
          : item.total_ppn_disetor > 0
          ? ("SEBAGIAN" as const)
          : ("BELUM_DISETOR" as const);

      return {
        ...item,
        neto_ppn_keluaran,
        sisa_belum_disetor,
        status_setoran,
      };
    });

  const ringkasan = rekap_periode.reduce(
    (acc, item) => {
      acc.total_dpp_komersial += item.total_dpp_komersial;
      acc.total_dpp_nilai_lain += item.total_dpp_nilai_lain;
      acc.total_ppn_keluaran += item.total_ppn_keluaran;
      acc.total_ppn_koreksi_retur += item.total_ppn_koreksi_retur;
      acc.neto_ppn_keluaran += item.neto_ppn_keluaran;
      acc.total_ppn_disetor += item.total_ppn_disetor;
      acc.sisa_belum_disetor += item.sisa_belum_disetor;
      return acc;
    },
    {
      total_dpp_komersial: 0,
      total_dpp_nilai_lain: 0,
      total_ppn_keluaran: 0,
      total_ppn_koreksi_retur: 0,
      neto_ppn_keluaran: 0,
      total_ppn_disetor: 0,
      sisa_belum_disetor: 0,
    }
  );

  return {
    ringkasan,
    rekap_periode,
  };
}

// ── PEMBAYARAN / SETORAN PPN KELUARAN ─────────────────────

// Laporan tetap tampil walaupun migration 020 (tabel pembayaran_ppn) belum dijalankan.
async function findPembayaranPPNUntukLaporan(filters: {
  tahun_periode?: number;
  bulan_periode?: number;
}) {
  try {
    return await findPembayaranPPN(filters);
  } catch (err) {
    if (err instanceof Error && err.message.includes("pembayaran_ppn")) {
      return [];
    }
    throw err;
  }
}

export async function getAllPembayaranPPN(filters?: {
  tahun_periode?: number;
  bulan_periode?: number;
  status?: string;
}) {
  return findPembayaranPPN(filters);
}

export async function createPembayaranPPN(
  input: unknown,
  actorUserId: number | null,
  approverUserId: number | null
) {
  const validated = createPembayaranPPNSchema.parse(input);
  const effectiveStatus =
    validated.status ??
    (validated.nominal_pembayaran > 0 ? "SUDAH_DIBAYAR" : "BELUM_DIBAYAR");

  // Validasi sisa terutang dilakukan atomik di RPC create_pembayaran_ppn_atomic.
  return createPembayaranPPNAtomic({
    bulan_periode: validated.bulan_periode,
    tahun_periode: validated.tahun_periode,
    nominal_pembayaran:
      effectiveStatus === "SUDAH_DIBAYAR" ? validated.nominal_pembayaran : 0,
    tanggal_pembayaran:
      effectiveStatus === "SUDAH_DIBAYAR" ? validated.tanggal_pembayaran ?? null : null,
    nomor_referensi: validated.nomor_referensi ?? null,
    status: effectiveStatus,
    catatan: validated.catatan ?? null,
    created_by: actorUserId,
    disetujui_oleh: effectiveStatus === "SUDAH_DIBAYAR" ? approverUserId : null,
  });
}

export async function lunasiPembayaranPPN(
  id: number,
  input: unknown,
  approverUserId: number | null
) {
  const validated = updatePembayaranPPNSchema.parse(input);

  return lunasiPembayaranPPNAtomic(id, {
    nominal_pembayaran: validated.nominal_pembayaran,
    tanggal_pembayaran: validated.tanggal_pembayaran,
    nomor_referensi: validated.nomor_referensi ?? null,
    catatan: validated.catatan ?? null,
    disetujui_oleh: approverUserId,
  });
}
