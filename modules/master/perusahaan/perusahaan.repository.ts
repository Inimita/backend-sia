import { supabaseAdmin } from "@/lib/supabase/admin";
import type { CreatePerusahaanInput } from "./perusahaan.types";

const TABLE = "perusahaan";

export async function findAll() {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select("*")
    .order("id_perusahaan", { ascending: true });

  if (error) throw error;

  return data;
}

export async function findById(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select("*")
    .eq("id_perusahaan", id)
    .maybeSingle();

  if (error) throw error;

  return data;
}

export async function create(
  input: CreatePerusahaanInput
) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .insert(input)
    .select()
    .single();

  if (error) throw error;

  return data;
}

export async function update(
  id: number,
  input: Partial<CreatePerusahaanInput>
) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .update(input)
    .eq("id_perusahaan", id)
    .select()
    .maybeSingle();

  if (error) throw error;

  return data;
}

export async function remove(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .delete()
    .eq("id_perusahaan", id)
    .select("id_perusahaan")
    .maybeSingle();

  if (error) throw error;

  return data;
}