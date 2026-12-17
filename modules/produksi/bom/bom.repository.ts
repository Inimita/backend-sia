import { supabaseAdmin } from "@/lib/supabase/admin";

export async function findAllBoms() {
  const { data, error } = await supabaseAdmin
    .from("bom")
    .select(`
      id_bom,
      versi,
      status_bom,
      products(product_id, sku, product_name),
      detail_bom(
        id_detail_bom,
        jumlah_kebutuhan,
        satuan,
        bahan(bahan_id, kode_bahan, nama_bahan, satuan)
      )
    `)
    .order("id_bom", { ascending: true });

  if (error) throw error;
  return data;
}

export async function findProducts() {
  const { data, error } = await supabaseAdmin
    .from("products")
    .select("product_id, sku, product_name, pack_spec, unit, is_active")
    .eq("is_active", true)
    .order("product_id", { ascending: true });

  if (error) throw error;
  return data;
}

export async function findProductById(id: number) {
  const { data, error } = await supabaseAdmin
    .from("products")
    .select("product_id, sku, product_name")
    .eq("product_id", id)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function findBahan() {
  const { data, error } = await supabaseAdmin
    .from("bahan")
    .select(
      "bahan_id, kode_bahan, nama_bahan, jenis_bahan, satuan, stok_saat_ini, stok_minimum, harga_standar, status",
    )
    .order("kode_bahan", { ascending: true });

  if (error) throw error;
  return data;
}

export async function findBahanByIds(ids: number[]) {
  const { data, error } = await supabaseAdmin
    .from("bahan")
    .select("bahan_id")
    .in("bahan_id", ids);

  if (error) throw error;
  return data ?? [];
}

export async function bomExists(idBom: string) {
  const { data, error } = await supabaseAdmin
    .from("bom")
    .select("id_bom")
    .eq("id_bom", idBom)
    .maybeSingle();

  if (error) throw error;
  return Boolean(data);
}

export async function insertBom(input: {
  id_bom: string;
  id_products: number;
  versi: string;
  details: { id_bahan: number; jumlah_kebutuhan: number; satuan: string }[];
}) {
  const { error: bomError } = await supabaseAdmin.from("bom").insert({
    id_bom: input.id_bom,
    id_products: input.id_products,
    versi: input.versi,
    status_bom: "Aktif",
  });
  if (bomError) throw bomError;

  const { error: detailError } = await supabaseAdmin.from("detail_bom").insert(
    input.details.map((detail) => ({ ...detail, id_bom: input.id_bom })),
  );
  if (detailError) {
    // Jangan tinggalkan BOM tanpa rincian bila rincian gagal disimpan.
    await supabaseAdmin.from("bom").delete().eq("id_bom", input.id_bom);
    throw detailError;
  }
}
