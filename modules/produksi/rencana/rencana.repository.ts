
import { supabaseAdmin } from "@/lib/supabase/admin";

const TABLE = "rencana_produksi";

export async function findAll() {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select(`
      *,
      bom(
        id_bom,
        versi,
        status_bom,
        products(
          product_id,
          product_name
        )
      )
    `)
    .order("id_rencana", { ascending: false });

  if (error) throw error;
  return data;
}

export async function findActiveBoms() {
  const { data, error } = await supabaseAdmin
    .from("bom")
    .select(`
      id_bom,
      versi,
      status_bom,
      products(
        product_id,
        product_name
      )
    `)
    .eq("status_bom", "Aktif")
    .order("id_bom", { ascending: true });

  if (error) throw error;
  return data;
}

export async function create(input: {
  id_bom: string;
  periode: string;
  target_produksi: number;
}) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .insert({
      id_bom: input.id_bom,
      periode: input.periode,
      target_produksi: input.target_produksi,
      status_rencana: "Aktif",
    })
    .select(`
      *,
      bom(
        id_bom,
        versi,
        status_bom,
        products(
          product_id,
          product_name
        )
      )
    `)
    .single();

  if (error) throw error;
  return data;
}
