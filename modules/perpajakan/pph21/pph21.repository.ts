
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isJenisPotonganPPh21, isValidISODate } from "./pph21.utils";

export const JENIS_PENGEMBALIAN_PPH21 = "Pengembalian Lebih Potong PPh 21";

export async function findTarifTER(
  kategori: "A" | "B" | "C",
  penghasilanBruto: number,
  tanggalPerhitungan: string
) {
  if (!isValidISODate(tanggalPerhitungan)) {
    throw new Error(`Format tanggal perhitungan tidak valid: ${tanggalPerhitungan}`);
  }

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

export async function findHistoriPPh21Tahunan(
  idKaryawan: number,
  tahunPeriode: number,
  sebelumBulan: number
) {
  const { data, error } = await supabaseAdmin
    .from("penggajian")
    .select(`
      id_penggajian,
      bulan_periode,
      gaji_kotor,
      tunjangan(jenis, jumlah),
      potongan(jenis, jumlah)
    `)
    .eq("id_karyawan", idKaryawan)
    .eq("tahun_periode", tahunPeriode)
    .lt("bulan_periode", sebelumBulan)
    .order("bulan_periode", { ascending: true });

  if (error) {
    throw new Error(`Gagal mengambil histori PPh 21 tahunan: ${error.message}`);
  }

  let totalBrutoSebelumnya = 0;
  let totalPPh21DipotongSebelumnya = 0;
  const bulanTercatat: number[] = [];

  for (const row of data ?? []) {
    bulanTercatat.push(Number(row.bulan_periode));
    const refundTunjangan = (row.tunjangan ?? [])
      .filter((t: { jenis: string; jumlah: number }) => t.jenis === JENIS_PENGEMBALIAN_PPH21)
      .reduce((sum: number, t: { jumlah: number }) => sum + Number(t.jumlah ?? 0), 0);

    totalBrutoSebelumnya += Math.max(0, Number(row.gaji_kotor ?? 0) - refundTunjangan);

    const pphBulanIni = (row.potongan ?? [])
      .filter((p: { jenis: string; jumlah: number }) => isJenisPotonganPPh21(p.jenis))
      .reduce((sum: number, p: { jumlah: number }) => sum + Number(p.jumlah ?? 0), 0);

    totalPPh21DipotongSebelumnya += pphBulanIni;
  }

  return {
    totalBrutoSebelumnya,
    totalPPh21DipotongSebelumnya,
    jumlahPeriodeSebelumnya: bulanTercatat.length,
    bulanTercatat,
  };
}