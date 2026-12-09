export type StatusPosting = "Draft" | "Posted";

export interface JurnalPenggajian {
  id_jurnal: number;
  id_penggajian: number;
  akun_id: number;
  tgl_jurnal: string;
  debit: number;
  kredit: number;
  status_posting: StatusPosting;
}

export interface LaporanPenggajian {
  laporan_id: number;
  id_jurnal: number | null;
  id_penggajian: number | null;
  id_karyawan: number | null;
  jenis_laporan: string;
  laporan_deskripsi: string | null;
  bulan_periode: number | null;
  tahun_periode: number | null;
}

export interface JurnalFilter {
  id_penggajian?: number;
  status_posting?: StatusPosting;
  tgl_mulai?: string;
  tgl_selesai?: string;
}

export interface LaporanFilter {
  id_karyawan?: number;
  jenis_laporan?: string;
  bulan_periode?: number;
  tahun_periode?: number;
}