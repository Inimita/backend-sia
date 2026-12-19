/**
 * Jurnal Umum & Buku Besar per siklus.
 * Memakai tabel bersama: akun, jurnal (kolom siklus, migration 020),
 * jurnal_detail, dan buku_besar.
 */

export const SIKLUS_JURNAL = [
  "pendapatan",
  "pengeluaran",
  "produksi",
  "penggajian",
  // Jurnal penutup & penyesuaian milik fungsi akuntansi pusat (migrasi 033).
  "akuntansi",
] as const;

export type SiklusJurnal = (typeof SIKLUS_JURNAL)[number];

export interface AkunRow {
  akun_id: number;
  akun_kode: string | null;
  akun_nama: string;
  grup_akun_id: number;
  saldo_normal: string | null;
}

export interface JurnalRow {
  jurnal_id: number;
  no_jurnal: string | null;
  tanggal_jurnal: string | null;
  deskripsi: string | null;
  jenis_sumber: string | null;
  sumber_id: number | null;
  status: string | null;
  siklus: SiklusJurnal;
  dibuat_oleh: number | null;
  diposting_oleh: number | null;
  tanggal_posting: string | null;
}

export interface JurnalDetailRow {
  jurnal_detail_id: number;
  jurnal_id: number;
  akun_id: number;
  debit: number | string | null;
  kredit: number | string | null;
}

export interface BukuBesarRow {
  buku_besar_id: number;
  akun_id: number;
  jurnal_detail_id: number;
  periode: string | null;
  debit: number | string | null;
  kredit: number | string | null;
  saldo: number | string | null;
}
