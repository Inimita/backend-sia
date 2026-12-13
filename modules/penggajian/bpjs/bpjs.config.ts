/**
 * Konfigurasi tarif dan batas upah BPJS Kesehatan & BPJS Ketenagakerjaan.
 *
 * Dasar hukum:
 * - BPJS Kesehatan: Perpres No. 64 Tahun 2020 jo. Perpres No. 59 Tahun 2024
 *   (4% perusahaan, 1% pekerja, batas atas upah Rp12.000.000/bulan).
 * - JHT: PP No. 46 Tahun 2015 (3,7% perusahaan, 2% pekerja, tanpa batas atas).
 * - JP: PP No. 45 Tahun 2015 Pasal 29 (2% perusahaan, 1% pekerja;
 *   batas upah tertinggi disesuaikan tahunan per 1 Maret:
 *   Rp10.547.400 [Mar 2025–Feb 2026], Rp11.086.300 [mulai Mar 2026]).
 * - JKK & JKM: PP No. 44 Tahun 2015 (100% ditanggung perusahaan, tanpa batas atas;
 *   JKK 0,24%–1,74% sesuai kelompok risiko, JKM 0,30%).
 */

export type KelompokRisikoJKK = "I" | "II" | "III" | "IV" | "V";

export const BATAS_UPAH_BPJS_KESEHATAN = 12_000_000;

export const TARIF_BPJS_KESEHATAN = {
  perusahaan: 0.04,
  karyawan: 0.01,
} as const;

export const TARIF_JHT = {
  perusahaan: 0.037,
  karyawan: 0.02,
} as const;

export const TARIF_JP = {
  perusahaan: 0.02,
  karyawan: 0.01,
} as const;

export const TARIF_JKK_BY_KELOMPOK: Record<KelompokRisikoJKK, number> = {
  I: 0.0024, // Sangat Rendah (0,24% - mis. perkantoran)
  II: 0.0054, // Rendah (0,54%)
  III: 0.0089, // Sedang (0,89%)
  IV: 0.0127, // Tinggi (1,27%)
  V: 0.0174, // Sangat Tinggi (1,74%)
};

export const TARIF_JKM_PERUSAHAAN = 0.003; // 0,30%

export function getBatasUpahJP(tahunPeriode: number, bulanPeriode: number): number {
  const ym = tahunPeriode * 100 + bulanPeriode;
  if (ym >= 202603) {
    return 11_086_300;
  }
  if (ym >= 202503) {
    return 10_547_400;
  }
  return 10_042_300;
}
