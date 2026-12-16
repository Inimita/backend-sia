import { supabaseAdmin } from "@/lib/supabase/admin";
import { isValidISODate } from "@/modules/perpajakan/pph21/pph21.utils";

export const ID_JENIS_PAJAK_PPN_KELUARAN = 1;

export interface TarifPPNRow {
  id_tarif: number;
  id_jenis_pajak: number;
  persentase_tarif: number;
  dasar_pengenaan_pajak: string | null;
  tanggal_mulai_berlaku: string | null;
  tanggal_akhir_berlaku: string | null;
  keterangan: string | null;
}

export async function findTarifPPNKeluaranAktif(
  tanggalInvoice: string
): Promise<TarifPPNRow> {
  if (!isValidISODate(tanggalInvoice)) {
    throw new Error(`Format tanggal invoice tidak valid: ${tanggalInvoice}`);
  }

  const { data: jenis, error: jenisErr } = await supabaseAdmin
    .from("jenis_pajak")
    .select("id_jenis_pajak, kode_pajak, status_aktif")
    .eq("kode_pajak", "PPN_KELUARAN")
    .eq("status_aktif", true)
    .maybeSingle();

  if (jenisErr) {
    throw new Error(`Gagal memeriksa master jenis_pajak: ${jenisErr.message}`);
  }
  if (!jenis) {
    throw new Error("Master jenis_pajak PPN_KELUARAN aktif tidak ditemukan.");
  }

  const { data, error } = await supabaseAdmin
    .from("tarif_pajak")
    .select("*")
    .eq("id_jenis_pajak", jenis.id_jenis_pajak)
    .or(
      `tanggal_mulai_berlaku.lte.${tanggalInvoice},tanggal_mulai_berlaku.is.null`
    )
    .or(
      `tanggal_akhir_berlaku.gte.${tanggalInvoice},tanggal_akhir_berlaku.is.null`
    )
    .order("tanggal_mulai_berlaku", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(`Gagal mengambil tarif_pajak PPN Keluaran: ${error.message}`);
  }

  if (!data) {
    throw new Error(
      `Tarif PPN Keluaran aktif untuk tanggal ${tanggalInvoice} tidak ditemukan di master tarif_pajak.`
    );
  }

  return {
    id_tarif: Number(data.id_tarif),
    id_jenis_pajak: Number(data.id_jenis_pajak),
    persentase_tarif: Number(data.persentase_tarif),
    dasar_pengenaan_pajak: data.dasar_pengenaan_pajak ?? null,
    tanggal_mulai_berlaku: data.tanggal_mulai_berlaku ?? null,
    tanggal_akhir_berlaku: data.tanggal_akhir_berlaku ?? null,
    keterangan: data.keterangan ?? null,
  };
}

export async function findPerhitunganPajakByInvoiceId(invoiceId: number) {
  const { data, error } = await supabaseAdmin
    .from("perhitungan_pajak")
    .select("*")
    .eq("id_invoice", invoiceId)
    .eq("id_jenis_pajak", ID_JENIS_PAJAK_PPN_KELUARAN)
    .order("id_perhitungan", { ascending: true });

  if (error) {
    throw new Error(
      `Gagal memeriksa riwayat perhitungan_pajak invoice #${invoiceId}: ${error.message}`
    );
  }
  return data ?? [];
}

export async function updateStatusPerhitunganPajakById(
  idPerhitungan: number,
  status: string,
  keterangan?: string | null
) {
  const { data, error } = await supabaseAdmin
    .from("perhitungan_pajak")
    .update({
      status_perhitungan: status,
      ...(keterangan !== undefined ? { keterangan } : {}),
    })
    .eq("id_perhitungan", idPerhitungan)
    .select("*")
    .single();

  if (error) {
    throw new Error(
      `Gagal memperbarui status perhitungan_pajak #${idPerhitungan}: ${error.message}`
    );
  }
  return data;
}

export async function insertPerhitunganPajakRetur(payload: {
  id_invoice: number;
  id_credit_note: number;
  id_tarif: number;
  dpp_komersial: number;
  dasar_pengenaan_pajak: number;
  jumlah_pajak: number;
  tanggal_perhitungan: string;
  keterangan: string;
}) {
  const { data, error } = await supabaseAdmin
    .from("perhitungan_pajak")
    .insert({
      id_invoice: payload.id_invoice,
      id_credit_note: payload.id_credit_note,
      id_jenis_pajak: ID_JENIS_PAJAK_PPN_KELUARAN,
      id_tarif: payload.id_tarif,
      dpp_komersial: payload.dpp_komersial,
      dasar_pengenaan_pajak: payload.dasar_pengenaan_pajak,
      jumlah_pajak: payload.jumlah_pajak,
      tanggal_perhitungan: payload.tanggal_perhitungan,
      status_perhitungan: "Adjustment",
      keterangan: payload.keterangan,
    })
    .select("*")
    .single();

  if (error) {
    throw new Error(
      `Gagal mencatat koreksi PPN Keluaran retur: ${error.message}`
    );
  }
  return data;
}

export async function findInvoicesForLaporanPPNKeluaran(filters?: {
  tahun_periode?: number;
  bulan_periode?: number;
}) {
  const selectWithMigration018 = `
      invoice_id,
      invoice_number,
      invoice_date,
      subtotal,
      discount_amount,
      dpp,
      dpp_nilai_lain,
      ppn,
      tax_rate_bps,
      id_tarif_ppn,
      total_amount,
      invoice_status,
      core_sync_status,
      efaktur_number,
      sales_orders(
        so_id,
        so_number,
        customers(customer_id, customer_name, tax_id)
      )
    `;
  const selectBase012 = `
      invoice_id,
      invoice_number,
      invoice_date,
      subtotal,
      discount_amount,
      dpp,
      ppn,
      tax_rate_bps,
      total_amount,
      invoice_status,
      core_sync_status,
      efaktur_number,
      sales_orders(
        so_id,
        so_number,
        customers(customer_id, customer_name, tax_id)
      )
    `;

  const runQuery = async (selectCols: string) => {
    let query = supabaseAdmin
      .from("invoices")
      .select(selectCols)
      .neq("invoice_status", "DRAFT")
      .order("invoice_date", { ascending: false })
      .order("invoice_id", { ascending: false });

    if (filters?.tahun_periode !== undefined) {
      const startYear = `${filters.tahun_periode}-01-01`;
      const endYear = `${filters.tahun_periode}-12-31`;
      query = query.gte("invoice_date", startYear).lte("invoice_date", endYear);
    }

    return query;
  };

  let { data, error } = await runQuery(selectWithMigration018);

  if (
    error &&
    (String(error.message ?? "").includes("dpp_nilai_lain") ||
      String(error.message ?? "").includes("id_tarif_ppn"))
  ) {
    // Kompatibel sebelum migration 018 diterapkan di Supabase
    const fallbackRes = await runQuery(selectBase012);
    data = fallbackRes.data;
    error = fallbackRes.error;
  }

  if (error) {
    throw new Error(`Gagal mengambil data invoice untuk laporan PPN: ${error.message}`);
  }

  const rows = (data ?? []) as unknown as Array<{
    invoice_id: number;
    invoice_number: string;
    invoice_date: string;
    subtotal: number;
    discount_amount: number;
    dpp: number;
    dpp_nilai_lain?: number | null;
    ppn: number;
    tax_rate_bps: number;
    id_tarif_ppn?: number | null;
    total_amount: number;
    invoice_status: string;
    core_sync_status?: string | null;
    efaktur_number?: string | null;
    sales_orders?: unknown;
  }>;
  if (filters?.bulan_periode !== undefined) {
    return rows.filter((r) => {
      const m = Number(String(r.invoice_date ?? "").split("-")[1]);
      return m === filters.bulan_periode;
    });
  }
  return rows;
}

export async function findAdjustmentsPPNKeluaran(filters?: {
  tahun_periode?: number;
  bulan_periode?: number;
}) {
  let query = supabaseAdmin
    .from("perhitungan_pajak")
    .select("*")
    .eq("id_jenis_pajak", ID_JENIS_PAJAK_PPN_KELUARAN)
    .eq("status_perhitungan", "Adjustment");

  if (filters?.tahun_periode !== undefined) {
    query = query
      .gte("tanggal_perhitungan", `${filters.tahun_periode}-01-01`)
      .lte("tanggal_perhitungan", `${filters.tahun_periode}-12-31`);
  }

  const { data, error } = await query;
  if (error) {
    // Jika kolom atau data belum tersedia, jangan mengarang; lempar error jelas
    throw new Error(`Gagal mengambil data koreksi PPN Keluaran: ${error.message}`);
  }

  const rows = data ?? [];
  if (filters?.bulan_periode !== undefined) {
    return rows.filter((r) => {
      const m = Number(String(r.tanggal_perhitungan ?? "").split("-")[1]);
      return m === filters.bulan_periode;
    });
  }
  return rows;
}

// ── PEMBAYARAN / SETORAN PPN KELUARAN (migration 020) ─────

export interface PembayaranPPNRow {
  id_pembayaran_pajak: number;
  bulan_periode: number;
  tahun_periode: number;
  total_pajak_terutang: number;
  nominal_pembayaran: number;
  tanggal_pembayaran: string | null;
  nomor_referensi: string | null;
  status: "BELUM_DIBAYAR" | "SUDAH_DIBAYAR";
  catatan: string | null;
  created_by: number | null;
  disetujui_oleh: number | null;
  disetujui_pada: string | null;
  created_at?: string;
  updated_at?: string;
}

export async function findPembayaranPPN(filters?: {
  tahun_periode?: number;
  bulan_periode?: number;
  status?: string;
}): Promise<PembayaranPPNRow[]> {
  let query = supabaseAdmin
    .from("pembayaran_ppn")
    .select("*")
    .order("tahun_periode", { ascending: false })
    .order("bulan_periode", { ascending: false })
    .order("id_pembayaran_pajak", { ascending: false });

  if (filters?.tahun_periode !== undefined) {
    query = query.eq("tahun_periode", filters.tahun_periode);
  }
  if (filters?.bulan_periode !== undefined) {
    query = query.eq("bulan_periode", filters.bulan_periode);
  }
  if (filters?.status) {
    query = query.eq("status", filters.status);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(`Gagal mengambil data pembayaran PPN: ${error.message}`);
  }
  return (data ?? []) as PembayaranPPNRow[];
}

export async function createPembayaranPPNAtomic(payload: {
  bulan_periode: number;
  tahun_periode: number;
  nominal_pembayaran: number;
  tanggal_pembayaran: string | null;
  nomor_referensi: string | null;
  status: "BELUM_DIBAYAR" | "SUDAH_DIBAYAR";
  catatan: string | null;
  created_by: number | null;
  disetujui_oleh: number | null;
}): Promise<PembayaranPPNRow> {
  const { data, error } = await supabaseAdmin.rpc("create_pembayaran_ppn_atomic", {
    p_bulan_periode: payload.bulan_periode,
    p_tahun_periode: payload.tahun_periode,
    p_nominal_pembayaran: payload.nominal_pembayaran,
    p_tanggal_pembayaran: payload.tanggal_pembayaran,
    p_nomor_referensi: payload.nomor_referensi,
    p_status: payload.status,
    p_catatan: payload.catatan,
    p_created_by: payload.created_by,
    p_disetujui_oleh: payload.disetujui_oleh,
  });

  if (error) {
    throw new Error(`Gagal menyimpan pembayaran PPN: ${error.message}`);
  }
  return data as PembayaranPPNRow;
}

export async function lunasiPembayaranPPNAtomic(
  id: number,
  payload: {
    nominal_pembayaran: number;
    tanggal_pembayaran: string;
    nomor_referensi: string | null;
    catatan: string | null;
    disetujui_oleh: number | null;
  }
): Promise<PembayaranPPNRow> {
  const { data, error } = await supabaseAdmin.rpc("lunasi_pembayaran_ppn_atomic", {
    p_id_pembayaran_pajak: id,
    p_nominal_pembayaran: payload.nominal_pembayaran,
    p_tanggal_pembayaran: payload.tanggal_pembayaran,
    p_nomor_referensi: payload.nomor_referensi,
    p_catatan: payload.catatan,
    p_disetujui_oleh: payload.disetujui_oleh,
  });

  if (error) {
    throw new Error(`Gagal melunasi pembayaran PPN: ${error.message}`);
  }
  return data as PembayaranPPNRow;
}
