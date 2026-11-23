
export interface Karyawan {
  id_karyawan: number;
  id_user: number | null;
  nama_karyawan: string;
  npwp: string | null;
  jabatan: string | null;
  tanggal_masuk: string | null;
  status_ptkp: string | null;
  gaji_pokok: number;
  tunjangan_jabatan: number;
  tarif_transport_harian: number;
  no_rekening: string | null;
  no_bpjs: string | null;
}

export type CreateKaryawanInput = {
  id_user?: number | null;
  nama_karyawan: string;
  npwp?: string | null;
  jabatan?: string | null;
  tanggal_masuk?: string | null;
  status_ptkp?: string | null;
  gaji_pokok: number;
  tunjangan_jabatan?: number;
  tarif_transport_harian?: number;
  no_rekening?: string | null;
  no_bpjs?: string | null;
};

export type UpdateKaryawanInput = Partial<CreateKaryawanInput>;
