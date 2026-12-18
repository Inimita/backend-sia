import { supabaseAdmin } from "@/lib/supabase/admin";
import type {
  JurnalFilter,
  LaporanFilter,
  StatusPosting,
} from "./jurnal.types";

const TABLE_JURNAL = "jurnal_penggajian";
const TABLE_LAPORAN = "laporan_penggajian";

// ── JURNAL PENGGAJIAN ────────────────────────────────────

export async function findAllJurnal(filters?: JurnalFilter) {
  let query = supabaseAdmin
    .from(TABLE_JURNAL)
    .select(
      `
      *,
      akun(
        akun_kode,
        akun_nama
      ),
      penggajian(
        id_penggajian,
        bulan_periode,
        tahun_periode,
        gaji_bersih,
        status,
        karyawan(
          id_karyawan,
          nama_karyawan,
          jabatan
        )
      )
    `
    )
    .order("tgl_jurnal", { ascending: false });

  if (filters?.id_penggajian) {
    query = query.eq("id_penggajian", filters.id_penggajian);
  }
  if (filters?.status_posting) {
    query = query.eq("status_posting", filters.status_posting);
  }
  if (filters?.tgl_mulai) {
    query = query.gte("tgl_jurnal", filters.tgl_mulai);
  }
  if (filters?.tgl_selesai) {
    query = query.lte("tgl_jurnal", filters.tgl_selesai);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export async function findJurnalById(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE_JURNAL)
    .select(
      `
      *,
      penggajian(
        id_penggajian,
        bulan_periode,
        tahun_periode,
        gaji_bersih,
        status
      )
    `
    )
    .eq("id_jurnal", id)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function createJurnal(input: {
  id_penggajian: number;
  akun_id: number;
  tgl_jurnal: string;
  debit: number;
  kredit: number;
  status_posting: StatusPosting;
}) {
  const { data, error } = await supabaseAdmin
    .from(TABLE_JURNAL)
    .insert(input)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function updateStatusPosting(
  id: number,
  status_posting: StatusPosting
) {
  const { data, error } = await supabaseAdmin
    .from(TABLE_JURNAL)
    .update({ status_posting })
    .eq("id_jurnal", id)
    .select()
    .maybeSingle();

  if (error) throw error;
  return data;
}

// ── LAPORAN PENGGAJIAN ───────────────────────────────────

export async function findAllLaporan(filters?: LaporanFilter) {
  let query = supabaseAdmin
    .from(TABLE_LAPORAN)
    .select(
      `
      *,
      karyawan(
        id_karyawan,
        nama_karyawan,
        jabatan
      ),
      penggajian(
        id_penggajian,
        gaji_kotor,
        gaji_bersih,
        status,
        tgl_bayar
      ),
      jurnal_penggajian(
        id_jurnal,
        tgl_jurnal,
        debit,
        kredit,
        status_posting
      )
    `
    )
    .order("laporan_id", { ascending: false });

  if (filters?.id_karyawan) {
    query = query.eq("id_karyawan", filters.id_karyawan);
  }
  if (filters?.jenis_laporan) {
    query = query.eq("jenis_laporan", filters.jenis_laporan);
  }
  if (filters?.bulan_periode) {
    query = query.eq("bulan_periode", filters.bulan_periode);
  }
  if (filters?.tahun_periode) {
    query = query.eq("tahun_periode", filters.tahun_periode);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export async function createLaporan(input: {
  id_jurnal?: number | null;
  id_penggajian?: number | null;
  id_karyawan?: number | null;
  jenis_laporan: string;
  laporan_deskripsi?: string | null;
  bulan_periode?: number | null;
  tahun_periode?: number | null;
}) {
  const { data, error } = await supabaseAdmin
    .from(TABLE_LAPORAN)
    .insert(input)
    .select()
    .single();

  if (error) throw error;
  return data;
}