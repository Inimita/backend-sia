/**
 * Tipe data modul RFQ.
 * Mengikuti struktur tabel public.rfq dan tabel terkait.
 */

export type NumericValue = number | string;

export interface CreateRfqInput {
  permintaan_id: number;
  pemasok_id: number;
  tanggal_rfq?: string | null;
}

export interface RecordRfqOfferInput {
  tanggal_penawaran: string;
  berlaku_sampai?: string | null;
  nilai_penawaran: number;
}

export interface EvaluateRfqInput {
  skor_evaluasi: number;
  dasar_pemilihan: string;
}

export interface SelectRfqInput {
  dasar_pemilihan: string;
}

export interface ListRfqOptions {
  permintaan_id?: number;
  pemasok_id?: number;
  status?: string;
  limit: number;
  cursor?: number;
}

export interface RfqRecord {
  rfq_id: number;
  no_rfq: string | null;
  permintaan_id: number;
  pemasok_id: number;
  dibuat_oleh: number;
  tanggal_rfq: string | null;
  tanggal_penawaran: string | null;
  berlaku_sampai: string | null;
  nilai_penawaran: NumericValue | null;
  skor_evaluasi: NumericValue | null;
  status_pemilihan: string | null;
  dasar_pemilihan: string | null;
  status: string | null;
}

export interface RfqPemasokRecord {
  pemasok_id: number;
  kode_pemasok: string | null;
  nama_pemasok: string;
  jenis_pemasok: string | null;
  status: string | null;
  status_kualifikasi: string | null;
  legalitas_berlaku_sampai: string | null;
  skor_kualitas: NumericValue | null;
  skor_pengiriman: NumericValue | null;
}

export interface RfqPermintaanRecord {
  permintaan_id: number;
  no_permintaan: string | null;
  status: string | null;
}

export interface RfqWithRelations extends RfqRecord {
  pemasok: RfqPemasokRecord | null;
  permintaan_bahan: RfqPermintaanRecord | null;
}

export interface RfqListResult {
  items: RfqWithRelations[];
  total: number;
  nextCursor: number | null;
}

export interface RfqRequestDetailRecord {
  detail_permintaan_id: number;
  permintaan_id: number;
  bahan_id: number;
  jumlah: NumericValue;
  jumlah_dibeli: NumericValue | null;
}