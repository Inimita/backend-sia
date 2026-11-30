/**
 * Tipe data modul pemasok.
 * Mengikuti struktur tabel public.pemasok pada SQL proyek.
 */

export type NumericValue = number | string;

export interface Pemasok {
  pemasok_id: number;
  kode_pemasok: string | null;
  nama_pemasok: string;
  jenis_pemasok: string | null;
  alamat: string | null;
  nomor_pajak: string | null;
  termin_pembayaran: string | null;
  status_kualifikasi: string | null;
  legalitas_berlaku_sampai: string | null;
  skor_kualitas: NumericValue | null;
  skor_pengiriman: NumericValue | null;
  status: string | null;
}

export interface CreatePemasokInput {
  kode_pemasok?: string | null;
  nama_pemasok: string;
  jenis_pemasok?: string | null;
  alamat?: string | null;
  nomor_pajak?: string | null;
  termin_pembayaran?: string | null;
  status_kualifikasi?: string | null;
  legalitas_berlaku_sampai?: string | null;
  skor_kualitas?: NumericValue | null;
  skor_pengiriman?: NumericValue | null;
  status?: string | null;
}

export type UpdatePemasokInput = Partial<CreatePemasokInput>;

export interface PemasokListQuery {
  search?: string;
  cursor?: number;
  limit: number;
}

export interface PaginatedPemasok {
  items: Pemasok[];
  total: number;
  nextCursor: string | null;
}

export interface DeletedPemasok {
  pemasok_id: number;
}