/**
 * Tipe data modul Permintaan Bahan (FPBB).
 * Mengikuti tabel:
 * - permintaan_bahan
 * - detail_permintaan_bahan
 * - bahan
 */

export interface DetailPermintaanBahanInput {
  bahan_id: number;
  jumlah: number;
  satuan?: string | null;
}

export interface CreatePermintaanBahanInput {
  tanggal_dibutuhkan: string;
  no_perintah_produksi?: string | null;
  departemen?: string | null;
  alasan?: string | null;
  prioritas?: string | null;
  details: DetailPermintaanBahanInput[];
}

export interface VerifyDetailPermintaanBahanInput {
  detail_permintaan_id: number;
  stok_tersedia: number;
}

export interface VerifyPermintaanBahanInput {
  layak_diproses: boolean;
  details: VerifyDetailPermintaanBahanInput[];
  catatan_perubahan?: string | null;
}

export interface PermintaanBahanQuery {
  status?: string;
  pemohon_id?: number;
  limit: number;
  cursor?: number;
}

export interface PermintaanBahanRecord {
  permintaan_id: number;
  no_permintaan: string | null;
  tanggal_permintaan: string | null;
  tanggal_dibutuhkan: string | null;
  no_perintah_produksi: string | null;
  pemohon_id: number;
  departemen: string | null;
  alasan: string | null;
  prioritas: string | null;
  catatan_perubahan: string | null;
  status: string | null;
  diverifikasi_oleh: number | null;
  tanggal_verifikasi: string | null;
}

export interface DetailPermintaanBahanRecord {
  detail_permintaan_id: number;
  permintaan_id: number;
  bahan_id: number;
  jumlah: number;
  satuan: string | null;
  stok_tersedia: number | null;
  jumlah_dibeli: number | null;
}

export interface BahanPermintaanRecord {
  bahan_id: number;
  kode_bahan: string | null;
  nama_bahan: string;
  jenis_bahan: string | null;
  satuan: string | null;
  stok_minimum: number | null;
  stok_saat_ini: number | null;
  status: string | null;
}

export interface DetailPermintaanBahanWithMaterial
  extends DetailPermintaanBahanRecord {
  bahan: BahanPermintaanRecord | null;
}

export interface PermintaanBahanWithDetails
  extends PermintaanBahanRecord {
  details: DetailPermintaanBahanWithMaterial[];
}

export interface CreateDetailPermintaanBahanRecord {
  permintaan_id: number;
  bahan_id: number;
  jumlah: number;
  satuan: string | null;
}

export interface VerificationDetailUpdate {
  detail_permintaan_id: number;
  stok_tersedia: number;
  jumlah_dibeli: number;
  previous_stok_tersedia: number | null;
  previous_jumlah_dibeli: number | null;
}

export interface PermintaanBahanListResult {
  items: PermintaanBahanWithDetails[];
  total: number;
  nextCursor: number | null;
}