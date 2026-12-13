import {
  BATAS_UPAH_BPJS_KESEHATAN,
  getBatasUpahJP,
  TARIF_BPJS_KESEHATAN,
  TARIF_JHT,
  TARIF_JKK_BY_KELOMPOK,
  TARIF_JKM_PERUSAHAAN,
  TARIF_JP,
  type KelompokRisikoJKK,
} from "./bpjs.config";

export const JENIS_BPJS_KESEHATAN_KARYAWAN = "BPJS Kesehatan Karyawan";
export const JENIS_JHT_KARYAWAN = "JHT Karyawan";
export const JENIS_JP_KARYAWAN = "JP Karyawan";

const JENIS_POTONGAN_BPJS_OTOMATIS = new Set([
  JENIS_BPJS_KESEHATAN_KARYAWAN.toLowerCase(),
  JENIS_JHT_KARYAWAN.toLowerCase(),
  JENIS_JP_KARYAWAN.toLowerCase(),
]);

export function isJenisPotonganBPJSOtomatis(jenis: string): boolean {
  return JENIS_POTONGAN_BPJS_OTOMATIS.has(jenis.trim().toLowerCase());
}

export function isJenisIuranJhtJpKaryawan(jenis: string): boolean {
  const norm = jenis.trim().toLowerCase();
  return (
    norm === JENIS_JHT_KARYAWAN.toLowerCase() ||
    norm === JENIS_JP_KARYAWAN.toLowerCase() ||
    norm === "iuran jht/jp karyawan"
  );
}

export interface HitungKomponenBPJSParams {
  upahDasar: number;
  tahunPeriode: number;
  bulanPeriode: number;
  noBpjs?: string | null;
  ikutBpjsKesehatan?: boolean;
  ikutBpjsKetenagakerjaan?: boolean;
  kelompokRisikoJKK?: KelompokRisikoJKK;
}

export interface KomponenBPJSResult {
  dasar_upah: {
    upah_penuh: number;
    dasar_kesehatan: number;
    dasar_jp: number;
    batas_atas_kesehatan: number;
    batas_atas_jp: number;
  };
  perusahaan: {
    bpjs_kesehatan: number;
    jht: number;
    jp: number;
    jkk: number;
    jkm: number;
    total_premi_objek_pph21: number;
    total_premi_non_objek_pph21: number;
    total_tanggungan_perusahaan: number;
  };
  karyawan: {
    bpjs_kesehatan: number;
    jht: number;
    jp: number;
    total_pengurang_pph21_masa_terakhir: number;
    total_potongan_karyawan: number;
  };
  potongan_items: Array<{
    jenis: string;
    keterangan: string;
    jumlah: number;
  }>;
}

export function hitungKomponenBPJS({
  upahDasar,
  tahunPeriode,
  bulanPeriode,
  noBpjs,
  ikutBpjsKesehatan = true,
  ikutBpjsKetenagakerjaan = true,
  kelompokRisikoJKK = "I",
}: HitungKomponenBPJSParams): KomponenBPJSResult {
  if (!Number.isFinite(upahDasar) || upahDasar < 0) {
    throw new Error("Upah dasar perhitungan BPJS tidak valid.");
  }
  if (!Number.isInteger(bulanPeriode) || bulanPeriode < 1 || bulanPeriode > 12) {
    throw new Error("Bulan periode perhitungan BPJS tidak valid.");
  }
  if (!(kelompokRisikoJKK in TARIF_JKK_BY_KELOMPOK)) {
    throw new Error(`Kelompok risiko JKK tidak valid: ${kelompokRisikoJKK}`);
  }

  const batasUpahJP = getBatasUpahJP(tahunPeriode, bulanPeriode);
  const dasarKesehatan = ikutBpjsKesehatan
    ? Math.min(upahDasar, BATAS_UPAH_BPJS_KESEHATAN)
    : 0;
  const dasarJP = ikutBpjsKetenagakerjaan ? Math.min(upahDasar, batasUpahJP) : 0;
  const dasarFullKetenagakerjaan = ikutBpjsKetenagakerjaan ? upahDasar : 0;

  // Tanggungan Perusahaan
  const bpjsKesehatanPerusahaan = Math.round(
    dasarKesehatan * TARIF_BPJS_KESEHATAN.perusahaan
  );
  const jhtPerusahaan = Math.round(
    dasarFullKetenagakerjaan * TARIF_JHT.perusahaan
  );
  const jpPerusahaan = Math.round(dasarJP * TARIF_JP.perusahaan);
  const tarifJKK = TARIF_JKK_BY_KELOMPOK[kelompokRisikoJKK];
  const jkkPerusahaan = Math.round(dasarFullKetenagakerjaan * tarifJKK);
  const jkmPerusahaan = Math.round(
    dasarFullKetenagakerjaan * TARIF_JKM_PERUSAHAAN
  );

  // Perlakuan pajak premi perusahaan (PMK 168/2023 & UU PPh):
  // JKK, JKM, dan BPJS Kesehatan dibayar perusahaan = penambah penghasilan bruto objek PPh 21.
  // JHT dan JP dibayar perusahaan = BUKAN objek PPh 21 pada saat iuran dibayarkan.
  const totalPremiObjekPPh21 =
    bpjsKesehatanPerusahaan + jkkPerusahaan + jkmPerusahaan;
  const totalPremiNonObjekPPh21 = jhtPerusahaan + jpPerusahaan;
  const totalTanggunganPerusahaan =
    totalPremiObjekPPh21 + totalPremiNonObjekPPh21;

  // Potongan Karyawan
  const bpjsKesehatanKaryawan = Math.round(
    dasarKesehatan * TARIF_BPJS_KESEHATAN.karyawan
  );
  const jhtKaryawan = Math.round(dasarFullKetenagakerjaan * TARIF_JHT.karyawan);
  const jpKaryawan = Math.round(dasarJP * TARIF_JP.karyawan);

  const totalPengurangPPh21MasaTerakhir = jhtKaryawan + jpKaryawan;
  const totalPotonganKaryawan =
    bpjsKesehatanKaryawan + totalPengurangPPh21MasaTerakhir;

  const noBpjsLabel = noBpjs ?? "-";
  const potongan_items: KomponenBPJSResult["potongan_items"] = [];

  if (bpjsKesehatanKaryawan > 0) {
    potongan_items.push({
      jenis: JENIS_BPJS_KESEHATAN_KARYAWAN,
      keterangan: `1% x Rp${dasarKesehatan} (Maks Rp${BATAS_UPAH_BPJS_KESEHATAN}) | Non-pengurang PPh 21 | No BPJS: ${noBpjsLabel}`,
      jumlah: bpjsKesehatanKaryawan,
    });
  }

  if (jhtKaryawan > 0) {
    potongan_items.push({
      jenis: JENIS_JHT_KARYAWAN,
      keterangan: `2% x Rp${dasarFullKetenagakerjaan} | Pengurang bruto masa pajak terakhir | No BPJS: ${noBpjsLabel}`,
      jumlah: jhtKaryawan,
    });
  }

  if (jpKaryawan > 0) {
    potongan_items.push({
      jenis: JENIS_JP_KARYAWAN,
      keterangan: `1% x Rp${dasarJP} (Maks Rp${batasUpahJP}) | Pengurang bruto masa pajak terakhir | No BPJS: ${noBpjsLabel}`,
      jumlah: jpKaryawan,
    });
  }

  return {
    dasar_upah: {
      upah_penuh: upahDasar,
      dasar_kesehatan: dasarKesehatan,
      dasar_jp: dasarJP,
      batas_atas_kesehatan: BATAS_UPAH_BPJS_KESEHATAN,
      batas_atas_jp: batasUpahJP,
    },
    perusahaan: {
      bpjs_kesehatan: bpjsKesehatanPerusahaan,
      jht: jhtPerusahaan,
      jp: jpPerusahaan,
      jkk: jkkPerusahaan,
      jkm: jkmPerusahaan,
      total_premi_objek_pph21: totalPremiObjekPPh21,
      total_premi_non_objek_pph21: totalPremiNonObjekPPh21,
      total_tanggungan_perusahaan: totalTanggunganPerusahaan,
    },
    karyawan: {
      bpjs_kesehatan: bpjsKesehatanKaryawan,
      jht: jhtKaryawan,
      jp: jpKaryawan,
      total_pengurang_pph21_masa_terakhir: totalPengurangPPh21MasaTerakhir,
      total_potongan_karyawan: totalPotonganKaryawan,
    },
    potongan_items,
  };
}
