export type NumericValue = number | string;

export type StatusJurnalProduksi = "Draft" | "Diposting";

export type JenisSumberJurnalProduksi =
  | "PRODUKSI_PEMAKAIAN_BAHAN"
  | "PRODUKSI_TKL"
  | "PRODUKSI_BOP"
  | "PRODUKSI_PENYELESAIAN"
  | "PRODUKSI_KERUGIAN_ABNORMAL";

export interface JurnalProduksiRecord {
  jurnal_id: number;
  no_jurnal: string | null;
  tanggal_jurnal: string | null;
  deskripsi: string | null;
  jenis_sumber: string | null;
  sumber_id: number | null;
  status: StatusJurnalProduksi | null;
  dibuat_oleh: number;
  diposting_oleh: number | null;
  tanggal_posting: string | null;
}

export interface JurnalProduksiDetailRecord {
  jurnal_detail_id: number;
  jurnal_id: number;
  akun_id: number;
  debit: NumericValue | null;
  kredit: NumericValue | null;
}

export interface JurnalProduksiDetailInput {
  akun_id: number;
  debit: NumericValue;
  kredit: NumericValue;
}

export interface JurnalProduksiCreateInput {
  tanggal_jurnal: string;
  deskripsi: string;
  jenis_sumber: JenisSumberJurnalProduksi;
  sumber_id: number;
  details: JurnalProduksiDetailInput[];
}

export type JurnalProduksiUpdateInput = JurnalProduksiCreateInput;

export interface JurnalProduksiListOptions {
  status?: StatusJurnalProduksi;
  tanggal_mulai?: string;
  tanggal_akhir?: string;
  limit: number;
  cursor?: number;
}

export interface JurnalProduksiDetailInsert {
  jurnal_id: number;
  akun_id: number;
  debit: string;
  kredit: string;
}

export interface JurnalProduksiBukuBesarInsert {
  akun_id: number;
  jurnal_detail_id: number;
  periode: string;
  debit: string;
  kredit: string;
  saldo: string;
}
