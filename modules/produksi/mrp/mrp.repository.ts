import { supabaseAdmin } from "@/lib/supabase/admin";

export async function findMrpSummary() {
  const { data, error } = await supabaseAdmin
    .from("bahan")
    .select(
      `
      bahan_id,
      nama_bahan,
      satuan,
      stok_saat_ini,
      detail_bom(jumlah_kebutuhan, satuan)
    `
    )
    .order("bahan_id", { ascending: true });

  if (error) throw error;
  return data;
}

export async function findStokByBahan(bahanId: string) {
  const { data, error } = await supabaseAdmin
    .from("bahan")
    .select("bahan_id, nama_bahan, stok_saat_ini, satuan")
    .eq("bahan_id", bahanId)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function updateStok(bahanId: string, jumlahBaru: number) {
  const { data, error } = await supabaseAdmin
    .from("bahan")
    .update({ stok_saat_ini: jumlahBaru })
    .eq("bahan_id", bahanId)
    .select()
    .maybeSingle();

  if (error) throw error;
  return data;
}
