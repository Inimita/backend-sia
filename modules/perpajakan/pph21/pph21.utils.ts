
export type KategoriTER = "A" | "B" | "C";

const PTKP_TAHUNAN_MAP: Record<string, number> = {
  "TK/0": 54_000_000,
  "TK/1": 58_500_000,
  "TK/2": 63_000_000,
  "TK/3": 67_500_000,
  "K/0": 58_500_000,
  "K/1": 63_000_000,
  "K/2": 67_500_000,
  "K/3": 72_000_000,
};

const KATEGORI_A = ["TK/0", "TK/1", "K/0"];
const KATEGORI_B = ["TK/2", "TK/3", "K/1", "K/2"];
const KATEGORI_C = ["K/3"];

const TARIF_PASAL_17: Array<{ batas: number; tarif: number }> = [
  { batas: 60_000_000, tarif: 0.05 },
  { batas: 250_000_000, tarif: 0.15 },
  { batas: 500_000_000, tarif: 0.25 },
  { batas: 5_000_000_000, tarif: 0.3 },
  { batas: Infinity, tarif: 0.35 },
];

export function normalizeStatusPTKP(
  statusPTKP: string | null | undefined
): string {
  if (!statusPTKP || !statusPTKP.trim()) {
    throw new Error("Status PTKP karyawan belum diisi.");
  }
  return statusPTKP.trim().toUpperCase();
}

export function getKategoriTER(
  statusPTKP: string | null | undefined
): KategoriTER {
  const status = normalizeStatusPTKP(statusPTKP);

  if (KATEGORI_A.includes(status)) return "A";
  if (KATEGORI_B.includes(status)) return "B";
  if (KATEGORI_C.includes(status)) return "C";

  throw new Error(`Status PTKP tidak valid: ${statusPTKP}`);
}

export function getPTKPTahunan(
  statusPTKP: string | null | undefined
): number {
  const status = normalizeStatusPTKP(statusPTKP);
  const ptkp = PTKP_TAHUNAN_MAP[status];
  if (ptkp === undefined) {
    throw new Error(`Status PTKP tidak valid: ${statusPTKP}`);
  }
  return ptkp;
}

/**
 * Biaya jabatan sesuai Pasal 21 ayat (3) UU PPh & PMK 168/2023:
 * 5% dari penghasilan bruto, maksimal Rp500.000/bulan (Rp6.000.000/tahun).
 */
export function hitungBiayaJabatan(
  penghasilanBrutoSetahun: number,
  jumlahBulanKerja = 12
): number {
  if (!Number.isFinite(penghasilanBrutoSetahun) || penghasilanBrutoSetahun < 0) {
    throw new Error("Penghasilan bruto tahunan tidak valid.");
  }
  if (!Number.isInteger(jumlahBulanKerja) || jumlahBulanKerja < 1 || jumlahBulanKerja > 12) {
    throw new Error("Jumlah bulan kerja harus antara 1 sampai 12.");
  }

  const limaPersen = Math.round(penghasilanBrutoSetahun * 0.05);
  const plafon = 500_000 * jumlahBulanKerja;
  return Math.min(limaPersen, plafon);
}

/**
 * Pembulatan Penghasilan Kena Pajak (PKP) ke bawah dalam ribuan penuh sesuai ketentuan DJP.
 */
export function bulatkanPKP(pkp: number): number {
  if (!Number.isFinite(pkp) || pkp <= 0) return 0;
  return Math.floor(pkp / 1000) * 1000;
}

/**
 * Tarif progresif Pasal 17 ayat (1) huruf a UU PPh (UU HPP).
 */
export function hitungPPh21Pasal17(pkp: number): number {
  const pkpBulat = bulatkanPKP(pkp);
  if (pkpBulat <= 0) return 0;

  let sisaPkp = pkpBulat;
  let batasSebelumnya = 0;
  let totalPajak = 0;

  for (const lapisan of TARIF_PASAL_17) {
    if (sisaPkp <= 0) break;
    const lebarLapisan =
      lapisan.batas === Infinity ? sisaPkp : lapisan.batas - batasSebelumnya;
    const kenaPajak = Math.min(sisaPkp, lebarLapisan);
    totalPajak += kenaPajak * lapisan.tarif;
    sisaPkp -= kenaPajak;
    batasSebelumnya = lapisan.batas;
  }

  return Math.round(totalPajak);
}

/**
 * Deteksi apakah nama jenis potongan merupakan PPh 21 (termasuk alias umum)
 * agar tidak dapat dimasukkan secara manual melalui jalur input potongan.
 */
export function isJenisPotonganPPh21(jenis: string): boolean {
  const normalized = jenis.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  return (
    normalized === "pphpasal21" ||
    normalized === "pph21" ||
    normalized === "pajakpenghasilan21" ||
    normalized === "pajakpenghasilanpasal21" ||
    normalized === "pajakpph21" ||
    normalized.includes("pph21") ||
    normalized.includes("pphpasal21")
  );
}

export function isValidISODate(tanggal: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) return false;
  const parsed = new Date(`${tanggal}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(tanggal);
}
