
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function findMrpOrders() {
  const { data, error } = await supabaseAdmin
    .from("production_order")
    .select(`
      id_order,
      target_quantity,
      status_order,
      rencana_produksi(
        bom(
          detail_bom(
            jumlah_kebutuhan,
            bahan(
              bahan_id,
              kode_bahan,
              nama_bahan,
              satuan,
              stok_saat_ini
            )
          )
        )
      )
    `)
    .in("status_order", [
      "Kekurangan bahan",
      "Menunggu bahan (FPBB)",
      "Siap dirilis",
    ])
    .order("id_order", { ascending: true });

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
