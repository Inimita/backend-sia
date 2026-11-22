export interface Perusahaan {
  id_perusahaan: number;
  nama_perusahaan: string;
  npwp: string;
  alamat: string | null;
  email: string | null;
  nomor_telepon: string | null;
  status_pkp: boolean;
  created_at: string;
}

export interface CreatePerusahaanInput {
  nama_perusahaan: string;
  npwp: string;
  alamat?: string | null;
  email?: string | null;
  nomor_telepon?: string | null;
  status_pkp?: boolean;
}