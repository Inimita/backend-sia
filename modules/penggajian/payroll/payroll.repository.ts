import { supabaseAdmin } from "@/lib/supabase/admin";
import type { PayrollStatus } from "./payroll.types";

const TABLE = "penggajian";

const SELECT_WITH_RELATIONS = `
  *,
  karyawan(
    id_karyawan,
    nama_karyawan,
    jabatan,
    npwp,
    status_ptkp,
    no_rekening,
    no_bpjs
  ),
  evaluasi_kinerja(
    id_evaluasi,
    periode_evaluasi,
    skor_kinerja
  ),
  tunjangan(
    id_tunjangan,
    jenis,
    jumlah
  ),
  potongan(
    id_potongan,
    jenis,
    keterangan,
    jumlah
  ),
  slip_gaji(
    id_slip,
    no_slip,
    tgl_terbit
  ),
  jurnal_penggajian(
    id_jurnal,
    akun_id,
    tgl_jurnal,
    debit,
    kredit,
    status_posting
  )
`;

export async function findAll(filters?: {
  id_karyawan?: number;
  bulan_periode?: number;
  tahun_periode?: number;
  status?: PayrollStatus;
}) {
  let query = supabaseAdmin
    .from(TABLE)
    .select(SELECT_WITH_RELATIONS)
    .order("id_penggajian", { ascending: false });

  if (filters?.id_karyawan) {
    query = query.eq("id_karyawan", filters.id_karyawan);
  }
  if (filters?.bulan_periode) {
    query = query.eq("bulan_periode", filters.bulan_periode);
  }
  if (filters?.tahun_periode) {
    query = query.eq("tahun_periode", filters.tahun_periode);
  }
  if (filters?.status) {
    query = query.eq("status", filters.status);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export async function findById(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select(SELECT_WITH_RELATIONS)
    .eq("id_penggajian", id)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function findByKaryawanAndPeriode(
  idKaryawan: number,
  bulan: number,
  tahun: number
) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select("id_penggajian")
    .eq("id_karyawan", idKaryawan)
    .eq("bulan_periode", bulan)
    .eq("tahun_periode", tahun)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function create(input: {
  id_karyawan: number;
  id_evaluasi?: number | null;
  user_id?: number | null;
  bulan_periode: number;
  tahun_periode: number;
  gaji_pokok: number;
  total_tunjangan: number;
  upah_lembur: number;
  total_potongan: number;
  gaji_kotor: number;
  gaji_bersih: number;
  status?: PayrollStatus;
}) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .insert({ ...input, status: input.status ?? "Draft_HRD" })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function update(
  id: number,
  input: Partial<{
    id_evaluasi: number | null;
    gaji_pokok: number;
    total_tunjangan: number;
    upah_lembur: number;
    total_potongan: number;
    gaji_kotor: number;
    gaji_bersih: number;
    status: PayrollStatus;
    tgl_bayar: string | null;
  }>
) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .update(input)
    .eq("id_penggajian", id)
    .select()
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function remove(id: number) {
  // 1. Hapus data anak terlebih dahulu agar tidak melanggar FK constraint
  const { error: errTunjangan } = await supabaseAdmin
    .from("tunjangan")
    .delete()
    .eq("id_penggajian", id);
  if (errTunjangan) throw errTunjangan;

  const { error: errPotongan } = await supabaseAdmin
    .from("potongan")
    .delete()
    .eq("id_penggajian", id);
  if (errPotongan) throw errPotongan;

  // 2. Hapus data induk penggajian
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .delete()
    .eq("id_penggajian", id)
    .select("id_penggajian")
    .maybeSingle();

  if (error) throw error;
  return data;
}

// ── TUNJANGAN & POTONGAN ─────────────────────────────────

export async function insertTunjangan(
  items: Array<{ id_penggajian: number; jenis: string; jumlah: number }>
) {
  if (items.length === 0) return [];
  const { data, error } = await supabaseAdmin
    .from("tunjangan")
    .insert(items)
    .select();

  if (error) throw error;
  return data;
}

export async function insertPotongan(
  items: Array<{
    id_penggajian: number;
    jenis: string;
    keterangan?: string | null;
    jumlah: number;
  }>
) {
  if (items.length === 0) return [];
  const { data, error } = await supabaseAdmin
    .from("potongan")
    .insert(items)
    .select();

  if (error) throw error;
  return data;
}

// ── SLIP GAJI ────────────────────────────────────────────

export async function upsertSlipGaji(input: {
  id_penggajian: number;
  no_slip: string;
  tgl_terbit: string;
}) {
  const { data, error } = await supabaseAdmin
    .from("slip_gaji")
    .upsert(input, { onConflict: "id_penggajian" })
    .select()
    .single();

  if (error) throw error;
  return data;
}

// ── JURNAL & LAPORAN PENGGAJIAN ──────────────────────────

export async function createJurnalEntries(
  entries: Array<{
    id_penggajian: number;
    akun_id: number;
    tgl_jurnal: string;
    debit: number;
    kredit: number;
    status_posting: string;
  }>
) {
  const { data, error } = await supabaseAdmin
    .from("jurnal_penggajian")
    .insert(entries)
    .select();

  if (error) throw error;
  return data;
}

export async function createLaporanPenggajian(input: {
  id_jurnal?: number | null;
  id_penggajian: number;
  id_karyawan: number;
  jenis_laporan: string;
  laporan_deskripsi: string;
  bulan_periode: number;
  tahun_periode: number;
}) {
  const { data, error } = await supabaseAdmin
    .from("laporan_penggajian")
    .insert(input)
    .select()
    .single();

  if (error) throw error;
  return data;
}

// ── HELPER INTEGRASI UC-03, UC-07, UC-10 ─────────────────

export async function findKaryawanById(idKaryawan: number) {
  const { data, error } = await supabaseAdmin
    .from("karyawan")
    .select("*")
    .eq("id_karyawan", idKaryawan)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function countUnverifiedAbsensi(
  idKaryawan: number,
  startDate: string,
  endDate: string
) {
  const { count, error } = await supabaseAdmin
    .from("absensi")
    .select("id_absensi", { count: "exact", head: true })
    .eq("id_karyawan", idKaryawan)
    .gte("tanggal", startDate)
    .lte("tanggal", endDate)
    .neq("status_verifikasi", "Terverifikasi");

  if (error) throw error;
  return count ?? 0;
}

export async function findApprovedLemburByPeriode(
  idKaryawan: number,
  startDate: string,
  endDate: string
) {
  const { data, error } = await supabaseAdmin
    .from("lembur")
    .select("id_lembur, durasi_jam")
    .eq("id_karyawan", idKaryawan)
    .eq("status_persetujuan", "Disetujui")
    .gte("tanggal", startDate)
    .lte("tanggal", endDate);

  if (error) throw error;
  return data ?? [];
}

export async function findEvaluasiByPeriode(
  idKaryawan: number,
  periodeEvaluasi: string
) {
  const { data, error } = await supabaseAdmin
    .from("evaluasi_kinerja")
    .select("id_evaluasi, skor_kinerja")
    .eq("id_karyawan", idKaryawan)
    .eq("periode_evaluasi", periodeEvaluasi)
    .maybeSingle();

  if (error) throw error;
  return data;
}

// ── ESS SLIP GAJI (UC-08) ────────────────────────────────

export async function findSlipGajiByKaryawan(
  idKaryawan: number,
  bulan?: number,
  tahun?: number
) {
  let query = supabaseAdmin
    .from(TABLE)
    .select(SELECT_WITH_RELATIONS)
    .eq("id_karyawan", idKaryawan)
    .eq("status", "Paid_Bank")
    .order("tahun_periode", { ascending: false })
    .order("bulan_periode", { ascending: false });

  if (bulan) query = query.eq("bulan_periode", bulan);
  if (tahun) query = query.eq("tahun_periode", tahun);

  const { data, error } = await query;
  if (error) throw error;
  return data;
}