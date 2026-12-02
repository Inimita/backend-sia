
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  CreateKaryawanInput,
  UpdateKaryawanInput,
} from "./karyawan.types";

const TABLE = "karyawan";

// GET semua karyawan
export async function getAllKaryawan() {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select("*")
    .order("id_karyawan", { ascending: true });

  if (error) throw error;

  return data;
}

// GET karyawan berdasarkan ID
export async function getKaryawanById(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select("*")
    .eq("id_karyawan", id)
    .maybeSingle();

  if (error) throw error;

  return data;
}

// POST tambah karyawan
export async function createKaryawan(
  input: CreateKaryawanInput
) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .insert(input)
    .select()
    .single();

  if (error) throw error;

  return data;
}

// PATCH update karyawan
export async function updateKaryawan(
  id: number,
  input: UpdateKaryawanInput
) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .update(input)
    .eq("id_karyawan", id)
    .select()
    .maybeSingle();

  if (error) throw error;

  return data;
}

// DELETE karyawan
export async function deleteKaryawan(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .delete()
    .eq("id_karyawan", id)
    .select()
    .maybeSingle();

  if (error) throw error;

  return data;
}