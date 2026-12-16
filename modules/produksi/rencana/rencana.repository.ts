
import { supabaseAdmin } from "@/lib/supabase/admin";
import { RencanaAvailabilityError } from "./rencana.errors";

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

export async function findActiveBomMaterials(idBom: string) {
  const { data, error } = await supabaseAdmin
    .from("bom")
    .select(`
      id_bom,
      status_bom,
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
    `)
    .eq("id_bom", idBom)
    .eq("status_bom", "Aktif")
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function createWithStockCheck(input: {
  id_bom: string;
  periode: string;
  target_produksi: number;
  satuan: string;
}) {
  const { data, error } = await supabaseAdmin.rpc(
    "create_rencana_produksi_checked",
    {
      p_id_bom: input.id_bom,
      p_periode: input.periode,
      p_target_produksi: input.target_produksi,
      p_satuan: input.satuan,
    },
  );

  if (error?.code === "22023") {
    throw new RencanaAvailabilityError(error.message);
  }
  if (error) throw error;
  return data;
}
