import { supabaseAdmin } from "@/lib/supabase/admin";
import type { CreateOrderInput, UpdateOrderInput } from "./orders.types";

const TABLE = "production_order";

export async function findAll() {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select(`
  *,
  rencana_produksi(
    id_rencana,
    periode,
    satuan,
    bom(
      id_bom,
      versi,
      products(product_id, product_name),
      detail_bom(
        id_detail_bom,
        jumlah_kebutuhan,
        satuan,
        bahan(
          bahan_id,
          nama_bahan,
          satuan,
          stok_saat_ini
        )
      )
    )
  )
`)
    .order("tanggal_order", { ascending: false });

  if (error) throw error;
  return data;
}

export async function findById(id: string) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select(
      `
      *,
      rencana_produksi(
        id_rencana,
        periode,
        satuan,
        bom(
          id_bom,
          versi,
          products(product_id, product_name),
          detail_bom(
            id_detail_bom,
            jumlah_kebutuhan,
            satuan,
            bahan(bahan_id, nama_bahan, satuan, stok_saat_ini)
          )
        )
      )
    `
    )
    .eq("id_order", id)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function findRencanaById(id: number) {
  const { data, error } = await supabaseAdmin
    .from("rencana_produksi")
    .select("id_rencana, periode")
    .eq("id_rencana", id)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function create(input: CreateOrderInput) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .insert(input)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function update(id: string, input: UpdateOrderInput) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .update(input)
    .eq("id_order", id)
    .select()
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function remove(id: string) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .delete()
    .eq("id_order", id)
    .select("id_order")
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function releaseAtomically(id: string) {
  const { data, error } = await supabaseAdmin.rpc(
    "release_production_order",
    {
      p_order_id: id,
    },
  );

  if (error) throw error;

  return data;
}