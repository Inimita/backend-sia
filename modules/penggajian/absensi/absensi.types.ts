export type StatusPersetujuan = "Menunggu" | "Disetujui" | "Ditolak";

export type StatusVerifikasiAbsensi =
  | "Belum Diverifikasi"
  | "Terverifikasi"
  | "Ditolak";

export interface CutiIzin {
  id_cuti: number;
  id_karyawan: number;
  tgl_mulai: string;
  tgl_selesai: string;
  jenis_cuti_izin: string;
  jumlah_hari: number;
  status_persetujuan: StatusPersetujuan;
}

export interface Lembur {
  id_lembur: number;
  id_karyawan: number;
  no_spkl: string;
  tanggal: string;
  jenis_hari: string | null;
  jam_mulai: string | null;
  jam_selesai: string | null;
  durasi_jam: number;
  status_persetujuan: StatusPersetujuan;
}

export interface Absensi {
  id_absensi: number;
  id_karyawan: number;
  id_lembur: number | null;
  id_cuti: number | null;
  tanggal: string;
  shift_kerja: string | null;
  jam_masuk: string | null;
  jam_keluar: string | null;
  status_kehadiran: string;
  menit_terlambat: number;
  status_verifikasi: StatusVerifikasiAbsensi;
  cuti_izin?: CutiIzin | null;
  lembur?: Lembur | null;
}

export interface AbsensiFilter {
  id_karyawan?: number;
  tanggal_mulai?: string;
  tanggal_selesai?: string;
  status_verifikasi?: StatusVerifikasiAbsensi;
}