
import { getKategoriTER } from "./pph21.utils";
import { findTarifTER } from "./pph21.repository";

interface HitungPPh21BulananParams {
  statusPTKP: string | null;
  penghasilanBruto: number;
  tanggalPerhitungan: string;
}

export async function hitungPPh21Bulanan({
  statusPTKP,
  penghasilanBruto,
  tanggalPerhitungan,
}: HitungPPh21BulananParams) {
  if (
    !Number.isFinite(penghasilanBruto) ||
    penghasilanBruto < 0
  ) {
    throw new Error("Penghasilan bruto tidak valid.");
  }

  const kategori = getKategoriTER(statusPTKP);

  const tarif = await findTarifTER(
    kategori,
    penghasilanBruto,
    tanggalPerhitungan
  );

  const jumlahPajak =
    (penghasilanBruto * tarif.persentase_ter) / 100;

  return {
    kategori_ter: kategori,
    id_detail_ter: tarif.id_detail_ter,
    persentase_ter: tarif.persentase_ter,
    dasar_pengenaan_pajak: penghasilanBruto,
    jumlah_pajak: jumlahPajak,
  };
}
