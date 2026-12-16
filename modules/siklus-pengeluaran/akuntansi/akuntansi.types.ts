/**
 * Tipe data modul Akuntansi.
 * Mengikuti tabel grup_akun, akun, jurnal, jurnal_detail,
 * buku_pembantu, dan buku_besar.
 */

export type NumericValue = number | string;

export type StatusJurnal = "Draft" | "Diposting";

export interface CreateGrupAkunInput {
  grup_akun_kode: string;
  grup_akun_nama: string;
}

export interface GrupAkunRecord {
  grup_akun_id: number;
  grup_akun_kode: string | null;
  grup_akun_nama: string;
}

export interface CreateAkunInput {
  akun_kode: string;
  akun_nama: string;
  grup_akun_id: number;
  saldo_normal: string;
}

export interface AkunRecord {
  akun_id: number;
  akun_kode: string | null;
  akun_nama: string;
  grup_akun_id: number;
  saldo_normal: string | null;
}

export interface JurnalDetailInput {
  akun_id: number;
  debit: NumericValue;
  kredit: NumericValue;
}

export interface BukuPembantuInput {
  pemasok_id: number;
  utang_id: number;
  debit: NumericValue;
  kredit: NumericValue;
  saldo: NumericValue;
}

export interface CreateJurnalInput {
  tanggal_jurnal: string;
  deskripsi: string;
  jenis_sumber: string;
  sumber_id: number;
  details: JurnalDetailInput[];
  buku_pembantu?: BukuPembantuInput[];
}

export interface JurnalRecord {
  jurnal_id: number;
  no_jurnal: string | null;
  tanggal_jurnal: string | null;
  deskripsi: string | null;
  jenis_sumber: string | null;
  sumber_id: number | null;
  status: string | null;
  siklus?: string | null;
  dibuat_oleh: number;
  diposting_oleh: number | null;
  tanggal_posting: string | null;
}

export interface JurnalDetailRecord {
  jurnal_detail_id: number;
  jurnal_id: number;
  akun_id: number;
  debit: NumericValue | null;
  kredit: NumericValue | null;
}

export interface JurnalDetailEnrichedRecord extends JurnalDetailRecord {
  akun_kode: string | null;
  akun_nama: string | null;
}

export interface BukuPembantuRecord {
  pembantu_id: number;
  pemasok_id: number;
  utang_id: number;
  jurnal_id: number;
  debit: NumericValue | null;
  kredit: NumericValue | null;
  saldo: NumericValue | null;
}

export interface BukuBesarRecord {
  buku_besar_id: number;
  akun_id: number;
  jurnal_detail_id: number;
  periode: string | null;
  debit: NumericValue | null;
  kredit: NumericValue | null;
  saldo: NumericValue | null;
}

export interface JurnalDetailInsert {
  jurnal_id: number;
  akun_id: number;
  debit: string;
  kredit: string;
}

export interface BukuPembantuInsert {
  pemasok_id: number;
  utang_id: number;
  jurnal_id: number;
  debit: string;
  kredit: string;
  saldo: string;
}

export interface BukuBesarInsert {
  akun_id: number;
  jurnal_detail_id: number;
  periode: string;
  debit: string;
  kredit: string;
  saldo: string;
}


export interface JurnalInsert {
  no_jurnal: string;
  tanggal_jurnal: string;
  deskripsi: string;
  jenis_sumber: string;
  sumber_id: number;
  status: StatusJurnal;
  siklus?: string;
  dibuat_oleh: number;
  diposting_oleh: number | null;
  tanggal_posting: string | null;
}

export interface ListJurnalOptions {
  status?: string;
  tanggal_mulai?: string;
  tanggal_akhir?: string;
  limit: number;
  cursor?: number;
}

export interface JurnalListItem extends JurnalRecord {
  total_debit: string;
  total_kredit: string;
}

export interface JurnalListResult {
  items: JurnalListItem[];
  total: number;
  nextCursor: number | null;
}

export interface JurnalWithDetails extends JurnalRecord {
  total_debit: string;
  total_kredit: string;
  details: JurnalDetailEnrichedRecord[];
  buku_pembantu: BukuPembantuRecord[];
}