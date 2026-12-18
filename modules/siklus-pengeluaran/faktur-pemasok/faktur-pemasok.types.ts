
/**
 * Tipe data modul Faktur Pemasok.
 * Mengikuti tabel:
 * - faktur_pemasok
 * - detail_faktur_pemasok
 * - pemasok
 */

export type NumericValue = number | string;

export type StatusPencocokanFaktur =
  | "Menunggu Pencocokan"
  | "Cocok"
  | "Ditahan";

export interface CreateDetailFakturInput {
  bahan_id: number;
  jumlah_ditagihkan: NumericValue;
  harga_satuan: NumericValue;
}

export interface CreateFakturPemasokInput {
  pemasok_id: number;
  po_id: number;
  nomor_faktur: string;
  tanggal_faktur: string;
  tanggal_jatuh_tempo: string;
  subtotal: NumericValue;
  jumlah_pajak: NumericValue;
  total_faktur: NumericValue;
  details: CreateDetailFakturInput[];
}

export interface DetailFakturPemasokRecord {
  detail_faktur_id: number;
  faktur_id: number;
  bahan_id: number;
  jumlah_ditagihkan: NumericValue;
  harga_satuan: NumericValue;
  subtotal: NumericValue;
}

export interface DetailFakturPemasokInsert {
  faktur_id: number;
  bahan_id: number;
  jumlah_ditagihkan: string;
  harga_satuan: string;
  subtotal: string;
}

export interface ListFakturPemasokOptions {
  pemasok_id?: number;
  status_pencocokan?: string;
  tanggal_mulai?: string;
  tanggal_akhir?: string;
  limit: number;
  cursor?: number;
}

export interface FakturPemasokRecord {
  faktur_id: number;
  pemasok_id: number;
  po_id: number | null;
  nomor_faktur: string | null;
  tanggal_faktur: string | null;
  tanggal_jatuh_tempo: string | null;
  subtotal: NumericValue | null;
  jumlah_pajak: NumericValue | null;
  total_faktur: NumericValue | null;
  status_pencocokan: string | null;
  alasan_penahanan: string | null;
  dicatat_oleh: number;
}

export interface PemasokFakturRecord {
  pemasok_id: number;
  kode_pemasok: string | null;
  nama_pemasok: string;
  status: string | null;
}

export interface FakturPemasokInsert {
  pemasok_id: number;
  po_id: number;
  nomor_faktur: string;
  tanggal_faktur: string;
  tanggal_jatuh_tempo: string;
  subtotal: string;
  jumlah_pajak: string;
  total_faktur: string;
  status_pencocokan: StatusPencocokanFaktur;
  alasan_penahanan: null;
  dicatat_oleh: number;
}

export interface UpdateStatusPencocokanInput {
  status_pencocokan: "Ditahan";
  alasan_penahanan: string;
}

export interface FakturPemasokWithSupplier
  extends FakturPemasokRecord {
  pemasok: PemasokFakturRecord | null;
}

export interface FakturPemasokWithDetails
  extends FakturPemasokWithSupplier {
  details: DetailFakturPemasokRecord[];
}

export interface FakturPemasokListResult {
  items: FakturPemasokRecord[];
  total: number;
  nextCursor: number | null;
}
