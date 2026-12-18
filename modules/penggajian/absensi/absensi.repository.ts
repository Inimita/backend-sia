import { supabaseAdmin } from "@/lib/supabase/admin";
import type {
  AbsensiFilter,
  StatusPersetujuan,
  StatusVerifikasiAbsensi,
} from "./absensi.types";

const TABLE_ABSENSI = "absensi";
const TABLE_CUTI = "cuti_izin";
const TABLE_LEMBUR = "lembur";

const SELECT_ABSENSI = `
  *,
  karyawan(
    id_karyawan,
    nama_karyawan,
    jabatan
  ),
  cuti_izin(
    id_cuti,
    tgl_mulai,
    tgl_selesai,
    jenis_cuti_izin,
    jumlah_hari,
    status_persetujuan
  ),
  lembur(
    id_lembur,
    no_spkl,
    tanggal,
    jenis_hari,
    durasi_jam,
    status_persetujuan
  )
`;

// ── ABSENSI ──────────────────────────────────────────────

export async function findAllAbsensi(filters?: AbsensiFilter) {
  let query = supabaseAdmin
    .from(TABLE_ABSENSI)
    .select(SELECT_ABSENSI)
    .order("tanggal", { ascending: false });

  if (filters?.id_karyawan) {
    query = query.eq("id_karyawan", filters.id_karyawan);
  }
  if (filters?.tanggal_mulai) {
    query = query.gte("tanggal", filters.tanggal_mulai);
  }
  if (filters?.tanggal_selesai) {
    query = query.lte("tanggal", filters.tanggal_selesai);
  }
  if (filters?.status_verifikasi) {
    query = query.eq("status_verifikasi", filters.status_verifikasi);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export async function findAbsensiById(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE_ABSENSI)
    .select(SELECT_ABSENSI)
    .eq("id_absensi", id)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function createAbsensi(input: {
  id_karyawan: number;
  id_lembur?: number | null;
  id_cuti?: number | null;
  tanggal: string;
  shift_kerja?: string | null;
  jam_masuk?: string | null;
  jam_keluar?: string | null;
  status_kehadiran: string;
  menit_terlambat: number;
}) {
  const { data, error } = await supabaseAdmin
    .from(TABLE_ABSENSI)
    .insert({ ...input, status_verifikasi: "Belum Diverifikasi" })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function updateStatusVerifikasiAbsensi(
  id: number,
  status_verifikasi: StatusVerifikasiAbsensi
) {
  const { data, error } = await supabaseAdmin
    .from(TABLE_ABSENSI)
    .update({ status_verifikasi })
    .eq("id_absensi", id)
    .select()
    .maybeSingle();

  if (error) throw error;
  return data;
}

// ── CUTI / IZIN ──────────────────────────────────────────

export async function findAllCuti(idKaryawan?: number) {
  let query = supabaseAdmin
    .from(TABLE_CUTI)
    .select("*, karyawan(id_karyawan, nama_karyawan, jabatan)")
    .order("tgl_mulai", { ascending: false });

  if (idKaryawan) {
    query = query.eq("id_karyawan", idKaryawan);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export async function findCutiById(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE_CUTI)
    .select("*")
    .eq("id_cuti", id)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function createCuti(input: {
  id_karyawan: number;
  tgl_mulai: string;
  tgl_selesai: string;
  jenis_cuti_izin: string;
  jumlah_hari: number;
}) {
  const { data, error } = await supabaseAdmin
    .from(TABLE_CUTI)
    .insert({ ...input, status_persetujuan: "Menunggu" })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function updateStatusCuti(
  id: number,
  status_persetujuan: StatusPersetujuan
) {
  const { data, error } = await supabaseAdmin
    .from(TABLE_CUTI)
    .update({ status_persetujuan })
    .eq("id_cuti", id)
    .select()
    .maybeSingle();

  if (error) throw error;
  return data;
}

// ── LEMBUR ───────────────────────────────────────────────

export async function findAllLembur(idKaryawan?: number) {
  let query = supabaseAdmin
    .from(TABLE_LEMBUR)
    .select("*, karyawan(id_karyawan, nama_karyawan, jabatan)")
    .order("tanggal", { ascending: false });

  if (idKaryawan) {
    query = query.eq("id_karyawan", idKaryawan);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export async function findLemburById(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE_LEMBUR)
    .select("*")
    .eq("id_lembur", id)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function createLembur(input: {
  id_karyawan: number;
  no_spkl: string;
  tanggal: string;
  jenis_hari?: string | null;
  jam_mulai?: string | null;
  jam_selesai?: string | null;
  durasi_jam: number;
}) {
  const { data, error } = await supabaseAdmin
    .from(TABLE_LEMBUR)
    .insert({ ...input, status_persetujuan: "Menunggu" })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function updateStatusLembur(
  id: number,
  status_persetujuan: StatusPersetujuan
) {
  const { data, error } = await supabaseAdmin
    .from(TABLE_LEMBUR)
    .update({ status_persetujuan })
    .eq("id_lembur", id)
    .select()
    .maybeSingle();

  if (error) throw error;
  return data;
}
// ── REKAP BULANAN ────────────────────────────────────────

export async function findAbsensiPeriode(idKaryawan: number, start: string, end: string) {
  const { data, error } = await supabaseAdmin
    .from(TABLE_ABSENSI)
    .select("id_absensi, id_lembur, status_verifikasi")
    .eq("id_karyawan", idKaryawan)
    .gte("tanggal", start)
    .lte("tanggal", end);
  if (error) throw error;
  return data ?? [];
}

export async function findLemburPeriode(idKaryawan: number, start: string, end: string) {
  const { data, error } = await supabaseAdmin
    .from(TABLE_LEMBUR)
    .select("id_lembur, status_persetujuan, durasi_jam")
    .eq("id_karyawan", idKaryawan)
    .gte("tanggal", start)
    .lte("tanggal", end);
  if (error) throw error;
  return data ?? [];
}

export async function deleteAbsensiByIds(ids: number[]) {
  if (ids.length === 0) return;
  const { error } = await supabaseAdmin.from(TABLE_ABSENSI).delete().in("id_absensi", ids);
  if (error) throw error;
}

export async function deleteLemburByIds(ids: number[]) {
  if (ids.length === 0) return;
  const { error } = await supabaseAdmin.from(TABLE_LEMBUR).delete().in("id_lembur", ids);
  if (error) throw error;
}

export async function insertAbsensiBulk(
  rows: Array<{
    id_karyawan: number;
    id_lembur: number | null;
    tanggal: string;
    shift_kerja: string;
    jam_masuk: string;
    jam_keluar: string;
    status_kehadiran: string;
    menit_terlambat: number;
  }>
) {
  const { data, error } = await supabaseAdmin
    .from(TABLE_ABSENSI)
    .insert(rows.map((row) => ({ ...row, status_verifikasi: "Belum Diverifikasi" })))
    .select("id_absensi");
  if (error) throw error;
  return data ?? [];
}

export async function setVerifikasiAbsensiByIds(ids: number[], status: StatusVerifikasiAbsensi) {
  if (ids.length === 0) return;
  const { error } = await supabaseAdmin
    .from(TABLE_ABSENSI)
    .update({ status_verifikasi: status })
    .in("id_absensi", ids);
  if (error) throw error;
}

export async function setStatusLemburByIds(ids: number[], status: StatusPersetujuan) {
  if (ids.length === 0) return;
  const { error } = await supabaseAdmin
    .from(TABLE_LEMBUR)
    .update({ status_persetujuan: status })
    .in("id_lembur", ids);
  if (error) throw error;
}

/** Karyawan aktif (belum keluar) untuk pengisian absensi otomatis. */
export async function findKaryawanAktif() {
  const { data, error } = await supabaseAdmin
    .from("karyawan")
    .select("id_karyawan, nama_karyawan, tanggal_masuk, tanggal_keluar")
    .is("tanggal_keluar", null)
    .order("id_karyawan", { ascending: true });

  if (error) throw error;
  return data ?? [];
}
