/**
 * Tipe data modul Pesanan Pembelian.
 * Mengikuti tabel:
 * - pesanan_pembelian
 * - detail_po
 * - log_persetujuan
 * - permintaan_bahan
 * - detail_permintaan_bahan
 * - rfq
 */

export type NumericValue = number | string;

export interface PoItemInput {
  bahan_id: number;
  jumlah: NumericValue;
  harga_satuan: NumericValue;
}

export interface CreatePoInput {
  permintaan_id: number;
  rfq_id: number;
  tanggal_po?: string | null;
  tanggal_pengiriman?: string | null;
  alamat_pengiriman?: string | null;
  termin_pembayaran?: string | null;
  jumlah_pajak?: NumericValue;
  alasan_darurat?: string | null;
  items: PoItemInput[];
}

export interface ListPoOptions {
  permintaan_id?: number;
  pemasok_id?: number;
  status_persetujuan?: string;
  limit: number;
  cursor?: number;
}


export interface ApprovalInput {
  keputusan: "Disetujui" | "Perlu Revisi";
  alasan: string;
  tingkat_persetujuan?: string | null;
}

export interface ResubmitPoInput {
  alasan: string;
}


export interface PoRecord {
  po_id: number;
  no_po: string | null;
  permintaan_id: number;
  rfq_id: number | null;
  pemasok_id: number;
  dibuat_oleh: number;
  tanggal_po: string | null;
  tanggal_pengiriman: string | null;
  alamat_pengiriman: string | null;
  termin_pembayaran: string | null;
  subtotal: NumericValue | null;
  jumlah_pajak: NumericValue | null;
  jumlah_total: NumericValue | null;
  status_persetujuan: string | null;
  alasan_darurat: string | null;
  tanggal_dikirim: string | null;
}

export interface PoDetailRecord {
  detail_po_id: number;
  po_id: number;
  bahan_id: number;
  jumlah: NumericValue;
  harga_satuan: NumericValue;
  total_baris: NumericValue;
}

export interface ApprovalLogRecord {
  persetujuan_id: number;
  po_id: number;
  jenis_dokumen: string | null;
  dokumen_id: number | null;
  penyetuju_id: number;
  tingkat_persetujuan: string | null;
  keputusan: string | null;
  alasan: string | null;
  tanggal_keputusan: string | null;
}

export interface PermintaanPoRecord {
  permintaan_id: number;
  no_permintaan: string | null;
  status: string | null;
}

export interface DetailPermintaanPoRecord {
  detail_permintaan_id: number;
  permintaan_id: number;
  bahan_id: number;
  jumlah: NumericValue;
  jumlah_dibeli: NumericValue | null;
}

export interface RfqPoRecord {
  rfq_id: number;
  no_rfq: string | null;
  permintaan_id: number;
  pemasok_id: number;
  berlaku_sampai: string | null;
  status_pemilihan: string | null;
  status: string | null;
}

export interface PoHeaderInsert {
  permintaan_id: number;
  rfq_id: number;
  pemasok_id: number;
  dibuat_oleh: number;
  tanggal_po: string;
  tanggal_pengiriman: string | null;
  alamat_pengiriman: string | null;
  termin_pembayaran: string | null;
  subtotal: string;
  jumlah_pajak: string;
  jumlah_total: string;
  status_persetujuan: string;
  alasan_darurat: string | null;
}

export interface PoDetailInsert {
  po_id: number;
  bahan_id: number;
  jumlah: string;
  harga_satuan: string;
  total_baris: string;
}

export interface ApprovalLogInsert {
  po_id: number;
  jenis_dokumen: string;
  dokumen_id: number;
  penyetuju_id: number;
  tingkat_persetujuan: string | null;
  keputusan: "Disetujui" | "Perlu Revisi" | "Diajukan Ulang";
  alasan: string;
  tanggal_keputusan: string;
}

export interface PoWithRelations extends PoRecord {
  details: PoDetailRecord[];
  approval_logs: ApprovalLogRecord[];
}

export interface PoListResult {
  items: PoRecord[];
  total: number;
  nextCursor: number | null;
}