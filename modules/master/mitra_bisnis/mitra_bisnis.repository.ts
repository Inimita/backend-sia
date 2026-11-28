
import { supabaseAdmin } from "@/lib/supabase/admin";

import type {
  CreateMitraBisnisInput,
  UpdateMitraBisnisInput,
} from "./mitra_bisnis.types";

const TABLE = "mitra_bisnis";

// GET semua mitra
export async function findAll() {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select("*")
    .order("id_mitra", { ascending: true });

  if (error) {
    throw error;
  }

  return data;
}

// GET mitra berdasarkan ID
export async function findById(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select("*")
    .eq("id_mitra", id)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data;
}

// POST tambah mitra
export async function create(
  input: CreateMitraBisnisInput
) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .insert(input)
    .select("*")
    .single();

  if (error) {
    throw error;
  }

  return data;
}

// PATCH update mitra
export async function update(
  id: number,
  input: UpdateMitraBisnisInput
) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .update(input)
    .eq("id_mitra", id)
    .select("*")
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data;
}

// DELETE mitra
export async function remove(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .delete()
    .eq("id_mitra", id)
    .select("*")
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data;
}