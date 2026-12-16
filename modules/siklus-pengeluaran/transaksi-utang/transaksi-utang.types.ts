/**
 * Tipe data modul Transaksi Utang.
 * Mengikuti tabel transaksi_utang, faktur_pemasok,
 * pesanan_pembelian, dan penerimaan_barang.
 */

export type NumericValue = number | string;

export type StatusUtang =
  | "Belum Dibayar"
  | "Dibayar Sebagian"
  | "Lunas";

export interface CreateTransaksiUtangInput {
  faktur_id: number;
  po_id: number;
  penerimaan_id: number;
  tanggal_utang?: string | null;
}

export interface ListTransaksiUtangOptions {
  faktur_id?: number;
  po_id?: number;
  status_utang?: string;
  tanggal_mulai?: string;
  tanggal_akhir?: string;
  limit: number;
  cursor?: number;
}

export interface TransaksiUtangRecord {
  utang_id: number;
  faktur_id: number;
  po_id: number;
  penerimaan_id: number;
  tanggal_utang: string | null;
  tanggal_jatuh_tempo: string | null;
  jumlah_utang: NumericValue | null;
  jumlah_sisa: NumericValue | null;
  status_utang: string | null;
  dicatat_oleh: number;
}

export interface FakturUtangRecord {
  faktur_id: number;
  pemasok_id: number;
  po_id: number | null;
  nomor_faktur: string | null;
  tanggal_faktur: string | null;
  tanggal_jatuh_tempo: string | null;
  total_faktur: NumericValue | null;
  status_pencocokan: string | null;
}

export interface PoUtangRecord {
  po_id: number;
  pemasok_id: number;
  no_po: string | null;
  status_persetujuan: string | null;
}

export interface PenerimaanUtangRecord {
  penerimaan_id: number;
  po_id: number;
  status_qc: string | null;
}

export interface TransaksiUtangInsert {
  faktur_id: number;
  po_id: number;
  penerimaan_id: number;
  tanggal_utang: string;
  tanggal_jatuh_tempo: string;
  jumlah_utang: string;
  jumlah_sisa: string;
  status_utang: StatusUtang;
  dicatat_oleh: number;
}

export interface PemasokUtangRecord {
  pemasok_id: number;
  kode_pemasok: string | null;
  nama_pemasok: string;
  termin_pembayaran: string | null;
}

export interface TransaksiUtangEnrichedRecord extends TransaksiUtangRecord {
  pemasok_id: number | null;
  kode_pemasok: string | null;
  nama_pemasok: string | null;
  nomor_faktur: string | null;
  status_pencocokan: string | null;
  no_po: string | null;
  pemasok: PemasokUtangRecord | null;
  faktur: FakturUtangRecord | null;
  pesanan_pembelian: PoUtangRecord | null;
}

export interface TransaksiUtangListResult {
  items: TransaksiUtangEnrichedRecord[];
  total: number;
  nextCursor: number | null;
}

export interface TransaksiUtangWithDocuments
  extends TransaksiUtangEnrichedRecord {
  penerimaan_barang: PenerimaanUtangRecord | null;
}