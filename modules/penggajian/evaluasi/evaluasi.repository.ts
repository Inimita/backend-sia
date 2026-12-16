import { supabaseAdmin } from "@/lib/supabase/admin";
import type { EvaluasiFilter } from "./evaluasi.types";

const TABLE = "evaluasi_kinerja";

const SELECT_WITH_KARYAWAN = `
  *,
  karyawan!fk_evaluasi_karyawan(
    id_karyawan,
    nama_karyawan,
    jabatan,
    id_atasan
  )
`;

export async function findAll(filters?: EvaluasiFilter) {
  let query = supabaseAdmin
    .from(TABLE)
    .select(SELECT_WITH_KARYAWAN)
    .order("id_evaluasi", { ascending: false });

  if (filters?.id_karyawan) {
    query = query.eq("id_karyawan", filters.id_karyawan);
  }
  if (filters?.periode_evaluasi) {
    query = query.eq("periode_evaluasi", filters.periode_evaluasi);
  }
  if (filters?.status) {
    query = query.eq("status", filters.status);
  }
  if (filters?.id_atasan) {
    query = query.eq("karyawan.id_atasan", filters.id_atasan);
  }

  const { data, error } = await query;
  if (error) throw error;

  if (filters?.id_atasan) {
    return (data ?? []).filter(
      (row: { karyawan?: { id_atasan?: number | null } | null }) =>
        row.karyawan?.id_atasan === filters.id_atasan
    );
  }

  return data;
}

export async function findById(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select(SELECT_WITH_KARYAWAN)
    .eq("id_evaluasi", id)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function findByKaryawanAndPeriode(
  idKaryawan: number,
  periodeEvaluasi: string
) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select("id_evaluasi")
    .eq("id_karyawan", idKaryawan)
    .eq("periode_evaluasi", periodeEvaluasi)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function findKaryawanById(idKaryawan: number) {
  const { data, error } = await supabaseAdmin
    .from("karyawan")
    .select("id_karyawan, id_user, nama_karyawan, jabatan, id_atasan")
    .eq("id_karyawan", idKaryawan)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function findKaryawanByUserId(idUser: number) {
  const { data, error } = await supabaseAdmin
    .from("karyawan")
    .select("id_karyawan, id_user, nama_karyawan, jabatan")
    .eq("id_user", idUser)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function findSubordinatesByAtasanId(idAtasan: number) {
  const { data, error } = await supabaseAdmin
    .from("karyawan")
    .select("id_karyawan, nama_karyawan, jabatan")
    .eq("id_atasan", idAtasan)
    .order("nama_karyawan", { ascending: true });

  if (error) throw error;
  return data ?? [];
}

export async function isUsedInPenggajian(idEvaluasi: number) {
  const { data, error } = await supabaseAdmin
    .from("penggajian")
    .select("id_penggajian")
    .eq("id_evaluasi", idEvaluasi)
    .limit(1);

  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

export async function createAtomic(params: {
  p_id_aktor_user: number;
  p_id_aktor_karyawan: number;
  p_id_karyawan: number;
  p_periode_evaluasi: string;
  p_skor_kinerja: number | null;
  p_keterangan_evaluasi: string | null;
}) {
  const { data, error } = await supabaseAdmin.rpc(
    "create_evaluasi_atomic",
    params
  );

  if (error) throw new Error(error.message);
  return Number(data);
}

export async function updateAtomic(params: {
  p_id_aktor_user: number;
  p_id_aktor_karyawan: number;
  p_id_evaluasi: number;
  p_set_skor_kinerja: boolean;
  p_skor_kinerja: number | null;
  p_set_keterangan_evaluasi: boolean;
  p_keterangan_evaluasi: string | null;
}) {
  const { data, error } = await supabaseAdmin.rpc(
    "update_evaluasi_atomic",
    params
  );

  if (error) throw new Error(error.message);
  return Number(data);
}

export async function transitionStatusAtomic(params: {
  p_id_aktor_user: number;
  p_id_aktor_karyawan: number;
  p_id_evaluasi: number;
  p_aksi: "SUBMIT" | "RETURN" | "VALIDATE";
  p_catatan?: string | null;
}) {
  const { data, error } = await supabaseAdmin.rpc(
    "transition_evaluasi_status_atomic",
    {
      p_id_aktor_user: params.p_id_aktor_user,
      p_id_aktor_karyawan: params.p_id_aktor_karyawan,
      p_id_evaluasi: params.p_id_evaluasi,
      p_aksi: params.p_aksi,
      p_catatan: params.p_catatan ?? null,
    }
  );

  if (error) throw new Error(error.message);
  return Number(data);
}

export async function deleteAtomic(params: {
  p_id_aktor_user: number;
  p_id_aktor_karyawan: number;
  p_id_evaluasi: number;
}) {
  const { data, error } = await supabaseAdmin.rpc(
    "delete_evaluasi_atomic",
    params
  );

  if (error) throw new Error(error.message);
  return Number(data);
}
