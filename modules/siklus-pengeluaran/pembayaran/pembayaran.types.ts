/**
 * Tipe data modul Pembayaran.
 * Mengikuti tabel pembayaran dan alokasi_pembayaran_utang.
 */

export type NumericValue = number | string;

export type StatusUtang =
  | "Belum Dibayar"
  | "Dibayar Sebagian"
  | "Lunas";

export interface PembayaranAllocationInput {
  utang_id: number;
  jumlah_alokasi: NumericValue;
}

export interface CreatePembayaranInput {
  tanggal_pembayaran?: string | null;
  rekening_bank: string;
  referensi_pembayaran?: string | null;
  berkas_bukti?: string | null;
  allocations: PembayaranAllocationInput[];
}

export interface ListPembayaranOptions {
  tanggal_mulai?: string;
  tanggal_akhir?: string;
  limit: number;
  cursor?: number;
}

export interface PembayaranRecord {
  pembayaran_id: number;
  no_pembayaran: string | null;
  tanggal_pembayaran: string | null;
  jumlah_pembayaran: NumericValue | null;
  rekening_bank: string | null;
  referensi_pembayaran: string | null;
  diotorisasi_oleh: number | null;
  dibayar_oleh: number | null;
  berkas_bukti: string | null;
}

export interface AlokasiPembayaranRecord {
  alokasi_id: number;
  pembayaran_id: number;
  utang_id: number;
  jumlah_alokasi: NumericValue;
}

export interface TransaksiUtangForPayment {
  utang_id: number;
  faktur_id: number;
  jumlah_utang: NumericValue | null;
  jumlah_sisa: NumericValue | null;
  status_utang: string | null;
}

export interface PembayaranInsert {
  no_pembayaran: string;
  tanggal_pembayaran: string;
  jumlah_pembayaran: string;
  rekening_bank: string;
  referensi_pembayaran: string | null;
  diotorisasi_oleh: number | null;
  dibayar_oleh: number;
  berkas_bukti: string | null;
}

export interface AlokasiPembayaranInsert {
  pembayaran_id: number;
  utang_id: number;
  jumlah_alokasi: string;
}

export interface UpdateSaldoUtangInput {
  utang_id: number;
  jumlah_sisa_lama: string;
  jumlah_sisa_baru: string;
  status_lama: string;
  status_baru: StatusUtang;
}

export interface AlokasiPembayaranEnrichedRecord
  extends AlokasiPembayaranRecord {
  nomor_faktur: string | null;
  nama_pemasok: string | null;
  faktur_id: number | null;
  pemasok_id: number | null;
  status_utang: string | null;
}

export interface PembayaranWithAllocations
  extends PembayaranRecord {
  metode_pembayaran: string;
  total_pembayaran: NumericValue | null;
  status_pembayaran: string;
  allocations: AlokasiPembayaranEnrichedRecord[];
}

export interface PembayaranListResult {
  items: PembayaranWithAllocations[];
  total: number;
  nextCursor: number | null;
}