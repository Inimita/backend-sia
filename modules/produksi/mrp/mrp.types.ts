export type MrpStatus =
  | "Tersedia lengkap"
  | "Kekurangan stok"
  | "FPBB diajukan";

export interface MrpItem {
  id_bahan: string;
  code: string;
  nama_bahan: string;
  satuan: string | null;
  stok_tersedia: number;
  total_kebutuhan: number;
  kekurangan: number;
  status: MrpStatus;
  order_terkait: string[];
}
