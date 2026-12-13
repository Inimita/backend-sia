
import {
  getKategoriTER,
  getPTKPTahunan,
  hitungBiayaJabatan,
  hitungPPh21Pasal17,
  bulatkanPKP,
  isValidISODate,
} from "./pph21.utils";
import { findTarifTER } from "./pph21.repository";

interface HitungPPh21BulananParams {
  statusPTKP: string | null | undefined;
  penghasilanBruto: number;
  tanggalPerhitungan: string;
  lookupTarifFn?: typeof findTarifTER;
}

export interface HitungPPh21MasaTerakhirParams {
  statusPTKP: string | null | undefined;
  penghasilanBrutoSetahun: number;
  iuranPensiunSetahun?: number;
  jumlahBulanKerja?: number;
  pph21DipotongSebelumnya?: number;
}

export async function hitungPPh21Bulanan({
  statusPTKP,
  penghasilanBruto,
  tanggalPerhitungan,
  lookupTarifFn = findTarifTER,
}: HitungPPh21BulananParams) {
  if (!Number.isFinite(penghasilanBruto) || penghasilanBruto < 0) {
    throw new Error("Penghasilan bruto tidak valid.");
  }

  if (!isValidISODate(tanggalPerhitungan)) {
    throw new Error(`Format tanggal perhitungan tidak valid: ${tanggalPerhitungan}`);
  }

  const kategori = getKategoriTER(statusPTKP);

  const tarif = await lookupTarifFn(
    kategori,
    penghasilanBruto,
    tanggalPerhitungan
  );

  const jumlahPajakMentah = (penghasilanBruto * tarif.persentase_ter) / 100;
  const jumlahPajak = Math.round(jumlahPajakMentah);

  return {
    metode: "TER_BULANAN" as const,
    kategori_ter: kategori,
    id_detail_ter: tarif.id_detail_ter,
    persentase_ter: tarif.persentase_ter,
    dasar_pengenaan_pajak: penghasilanBruto,
    jumlah_pajak_mentah: jumlahPajakMentah,
    jumlah_pajak: jumlahPajak,
  };
}

/**
 * Penghitungan PPh 21 Masa Pajak Terakhir (Desember atau bulan berhenti kerja)
 * berdasarkan PP 58/2023 & PMK 168/2023 menggunakan tarif progresif Pasal 17 UU PPh.
 */
export function hitungPPh21MasaTerakhir({
  statusPTKP,
  penghasilanBrutoSetahun,
  iuranPensiunSetahun = 0,
  jumlahBulanKerja = 12,
  pph21DipotongSebelumnya = 0,
}: HitungPPh21MasaTerakhirParams) {
  if (!Number.isFinite(penghasilanBrutoSetahun) || penghasilanBrutoSetahun < 0) {
    throw new Error("Penghasilan bruto setahun tidak valid.");
  }
  if (!Number.isFinite(iuranPensiunSetahun) || iuranPensiunSetahun < 0) {
    throw new Error("Iuran pensiun/JHT/JP tahunan tidak valid.");
  }
  if (!Number.isFinite(pph21DipotongSebelumnya) || pph21DipotongSebelumnya < 0) {
    throw new Error("Kredit pajak PPh 21 sebelumnya tidak valid.");
  }

  const biayaJabatan = hitungBiayaJabatan(
    penghasilanBrutoSetahun,
    jumlahBulanKerja
  );
  const penghasilanNetoSetahun = Math.max(
    0,
    penghasilanBrutoSetahun - biayaJabatan - iuranPensiunSetahun
  );
  const ptkpSetahun = getPTKPTahunan(statusPTKP);
  const pkpSetahun = bulatkanPKP(
    Math.max(0, penghasilanNetoSetahun - ptkpSetahun)
  );
  const pph21TerutangSetahun = hitungPPh21Pasal17(pkpSetahun);
  const jumlahPajak = Math.round(pph21TerutangSetahun - pph21DipotongSebelumnya);

  const statusRekonsiliasi =
    jumlahPajak > 0
      ? ("KURANG_POTONG" as const)
      : jumlahPajak < 0
      ? ("LEBIH_POTONG" as const)
      : ("NIHIL" as const);

  return {
    metode: "PASAL_17_REKONSILIASI" as const,
    penghasilan_bruto_setahun: penghasilanBrutoSetahun,
    biaya_jabatan: biayaJabatan,
    iuran_pensiun_setahun: iuranPensiunSetahun,
    penghasilan_neto_setahun: penghasilanNetoSetahun,
    ptkp_setahun: ptkpSetahun,
    pkp_setahun: pkpSetahun,
    pph21_terutang_setahun: pph21TerutangSetahun,
    kredit_pajak_sebelumnya: pph21DipotongSebelumnya,
    jumlah_pajak: jumlahPajak,
    status_rekonsiliasi: statusRekonsiliasi,
  };
}
