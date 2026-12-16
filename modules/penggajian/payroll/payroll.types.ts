export type PayrollStatus = "Draft_HRD" | "Approved_Finance" | "Paid_Bank";

export type JurnalPostingStatus = "Draft" | "Posted";

export interface Tunjangan {
  id_tunjangan: number;
  id_penggajian: number;
  jenis: string;
  jumlah: number;
}

export interface Potongan {
  id_potongan: number;
  id_penggajian: number;
  jenis: string;
  keterangan: string | null;
  jumlah: number;
}

export interface SlipGaji {
  id_slip: number;
  id_penggajian: number;
  no_slip: string;
  tgl_terbit: string;
}

export interface JurnalPenggajian {
  id_jurnal: number;
  id_penggajian: number;
  akun_id: number;
  tgl_jurnal: string;
  debit: number;
  kredit: number;
  status_posting: JurnalPostingStatus;
}

export interface Penggajian {
  id_penggajian: number;
  id_karyawan: number;
  id_evaluasi: number | null;
  user_id: number | null;
  bulan_periode: number;
  tahun_periode: number;
  gaji_pokok: number;
  total_tunjangan: number;
  upah_lembur: number;
  total_potongan: number;
  gaji_kotor: number;
  gaji_bersih: number;
  status: PayrollStatus;
  tgl_bayar: string | null;
  tunjangan?: Tunjangan[];
  potongan?: Potongan[];
  slip_gaji?: SlipGaji | null;
  jurnal_penggajian?: JurnalPenggajian[];
}

export interface CreatePenggajianInput {
  id_karyawan: number;
  id_evaluasi?: number | null;
  user_id?: number | null;
  bulan_periode: number;
  tahun_periode: number;
  gaji_pokok: number;
  upah_lembur?: number;
  tunjangan?: Array<{ jenis: string; jumlah: number }>;
  potongan?: Array<{ jenis: string; keterangan?: string | null; jumlah: number }>;
}

export interface AddTunjanganInput {
  jenis: string;
  jumlah: number;
}

export interface AddPotonganInput {
  jenis: string;
  keterangan?: string | null;
  jumlah: number;
}

export interface PayPenggajianInput {
  tgl_bayar?: string;
  akun_beban_gaji_id: number;
  akun_kas_bank_id: number;
}