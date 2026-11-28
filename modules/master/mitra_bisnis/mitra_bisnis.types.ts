
export type JenisMitra =
  | "Supplier"
  | "Vendor Jasa"
  | "Customer"
  | "Relasi Asing";

export interface MitraBisnis {
  id_mitra: number;
  nama_mitra: string;
  jenis_mitra: JenisMitra;
  npwp: string | null;
  alamat: string | null;
  negara: string | null;
  status_wajib_pajak: string | null;
}

export interface CreateMitraBisnisInput {
  nama_mitra: string;
  jenis_mitra: JenisMitra;
  npwp?: string | null;
  alamat?: string | null;
  negara?: string;
  status_wajib_pajak?: string | null;
}

export type UpdateMitraBisnisInput =
  Partial<CreateMitraBisnisInput>;
