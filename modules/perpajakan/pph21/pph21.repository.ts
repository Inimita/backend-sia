
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function findTarifTER(
  kategori: "A" | "B" | "C",
  penghasilanBruto: number,
  tanggalPerhitungan: string
) {
  const { data, error } = await supabaseAdmin
    .from("detail_tarif_ter")
    .select(
      "id_detail_ter, kategori_ter, batas_bruto_min, batas_bruto_max, persentase_tarif"
    )
    .eq("kategori_ter", kategori)
    .lte("batas_bruto_min", penghasilanBruto)
    .or(
      `batas_bruto_max.gte.${penghasilanBruto},batas_bruto_max.is.null`
    )
    .lte("tanggal_mulai_berlaku", tanggalPerhitungan)
    .or(
      `tanggal_akhir_berlaku.gte.${tanggalPerhitungan},tanggal_akhir_berlaku.is.null`
    )
    .maybeSingle();

  if (error) {
    throw new Error(`Gagal mengambil tarif TER: ${error.message}`);
  }

  if (!data) {
    throw new Error(
      `Tarif TER kategori ${kategori} untuk bruto Rp${penghasilanBruto} tidak ditemukan.`
    );
  }

  return {
    id_detail_ter: data.id_detail_ter,
    kategori_ter: data.kategori_ter,
    persentase_ter: Number(data.persentase_tarif),
  };
}