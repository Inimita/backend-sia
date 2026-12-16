/**
 * Tipe data modul Penerimaan Barang.
 * Mengikuti tabel:
 * - penerimaan_barang
 * - detail_penerimaan_barang
 * - pesanan_pembelian
 * - detail_po
 * - bahan
 */

export type NumericValue = number | string;

export interface ReceiveItemInput {
  bahan_id: number;
  jumlah_diterima: NumericValue;
  nomor_batch?: string | null;
  lokasi_penyimpanan?: string | null;
}

export interface CreatePenerimaanInput {
  po_id: number;
  tanggal_penerimaan?: string | null;
  nomor_surat_jalan?: string | null;
  catatan_selisih?: string | null;
  details: ReceiveItemInput[];
}

export interface QcItemInput {
  detail_penerimaan_id: number;
  jumlah_lolos: NumericValue;
  jumlah_ditolak: NumericValue;
}

export interface ProcessQcInput {
  details: QcItemInput[];
  catatan_selisih?: string | null;
}

export interface ListPenerimaanOptions {
  po_id?: number;
  status_qc?: string;
  limit: number;
  cursor?: number;
}

export interface PenerimaanRecord {
  penerimaan_id: number;
  no_penerimaan: string | null;
  po_id: number;
  tanggal_penerimaan: string | null;
  nomor_surat_jalan: string | null;
  diterima_oleh: number;
  status_qc: string | null;
  qc_oleh: number | null;
  tanggal_qc: string | null;
  catatan_selisih: string | null;
}

export interface DetailPenerimaanRecord {
  detail_penerimaan_id: number;
  penerimaan_id: number;
  bahan_id: number;
  jumlah_dipesan: NumericValue | null;
  jumlah_diterima: NumericValue | null;
  jumlah_lolos: NumericValue | null;
  jumlah_ditolak: NumericValue | null;
  nomor_batch: string | null;
  lokasi_penyimpanan: string | null;
}

export interface PoPenerimaanRecord {
  po_id: number;
  no_po: string | null;
  status_persetujuan: string | null;
  tanggal_dikirim: string | null;
}

export interface PoDetailPenerimaanRecord {
  detail_po_id: number;
  po_id: number;
  bahan_id: number;
  jumlah: NumericValue;
}

export interface BahanStokRecord {
  bahan_id: number;
  nama_bahan: string;
  stok_saat_ini: NumericValue | null;
}

export interface DetailPenerimaanInsert {
  penerimaan_id: number;
  bahan_id: number;
  jumlah_dipesan: string;
  jumlah_diterima: string;
  jumlah_lolos: null;
  jumlah_ditolak: null;
}

export interface DetailPenerimaanWithBahan
  extends DetailPenerimaanRecord {
  bahan: {
    bahan_id: number;
    nama_bahan: string;
    stok_saat_ini: NumericValue | null;
  } | null;
}

export interface QcUserRecord {
  id_user: number;
  nama_lengkap: string | null;
}

export interface PenerimaanWithDetails extends PenerimaanRecord {
  qc_user: QcUserRecord | null;
  details: DetailPenerimaanWithBahan[];
}

export interface PenerimaanListResult {
  items: PenerimaanWithDetails[];
  total: number;
  nextCursor: number | null;
}

export interface ReceiptQuantitySummary {
  bahan_id: number;
  jumlah_dipesan: NumericValue;
  jumlah_sudah_diterima: NumericValue;
}