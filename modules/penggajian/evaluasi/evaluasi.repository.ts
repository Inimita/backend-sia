import { supabaseAdmin } from "@/lib/supabase/admin";
import type {
  CreateEvaluasiInput,
  EvaluasiFilter,
  UpdateEvaluasiInput,
} from "./evaluasi.types";

const TABLE = "evaluasi_kinerja";

const SELECT_WITH_KARYAWAN = `
  *,
  karyawan(
    id_karyawan,
    nama_karyawan,
    jabatan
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

  const { data, error } = await query;
  if (error) throw error;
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

export async function create(input: CreateEvaluasiInput) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .insert({
      id_karyawan: input.id_karyawan,
      periode_evaluasi: input.periode_evaluasi,
      skor_kinerja: input.skor_kinerja ?? null,
      keterangan_evaluasi: input.keterangan_evaluasi ?? null,
    })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function update(id: number, input: UpdateEvaluasiInput) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .update(input)
    .eq("id_evaluasi", id)
    .select()
    .maybeSingle();

  if (error) throw error;
  return data;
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

export async function remove(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .delete()
    .eq("id_evaluasi", id)
    .select("id_evaluasi")
    .maybeSingle();

  if (error) throw error;
  return data;
}