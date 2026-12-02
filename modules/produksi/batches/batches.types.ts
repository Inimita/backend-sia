export type BatchStatus =
  | "Dalam Proses"
  | "Menunggu QC"
  | "Ditahan"
  | "Dirilis QC";

export type QcReleaseState = "Dirilis QC" | "Menunggu QC" | "Ditahan";

export type StorageState =
  | "Tersimpan di AS/RS"
  | "Siap disimpan"
  | "Karantina QC"
  | "Belum di gudang";

export type InventorySyncState =
  | "Tersinkron ke Stok"
  | "Menunggu konfirmasi"
  | "Ditangguhkan";

export type HppAuditStatus =
  | "Terverifikasi Audit"
  | "Perlu tinjauan HPP"
  | "Menunggu penyelesaian batch";

export interface Batch {
  id_batch: number;
  id_order: string;
  kode_batch: string;
  tanggal_produksi: string | null;
  tanggal_kedaluwarsa: string | null;
  status_mutu: BatchStatus | null;
  // QC fields (from pemeriksaan_qc)
  qc_release_state: QcReleaseState;
  hold_reason: string | null;
  hold_zone: string | null;
  // Storage fields (from penyimpanan_gudang)
  storage_state: StorageState;
  inventory_sync_state: InventorySyncState;
  asrs_zone: string | null;
  asrs_location: string | null;
  stored_qty: number;
  fg_receipt_ref: string | null;
  // Cost fields (from biaya_produksi + perhitungan_hpp)
  material_cost: number;
  labor_cost: number;
  overhead_cost: number;
  hpp_per_unit: number | null;
  hpp_audit_status: HppAuditStatus;
  hpp_journal_ref: string | null;
  hpp_controller_note: string | null;
  // Quantities
  planned_qty: number;
  actual_qty: number;
  reject_qty: number;
}

export interface CreateBatchInput {
  id_order: string;
  kode_batch: string;
  tanggal_produksi?: string | null;
  tanggal_kedaluwarsa?: string | null;
  status_mutu?: BatchStatus | null;
}

export interface RecordHasilInput {
  actual_qty: number;
  reject_qty: number;
  process_note?: string;
}

export interface QcActionInput {
  action: "rilis" | "tahan";
  qc_note?: string;
  hold_reason?: string;
}

export interface StorageConfirmInput {
  asrs_location: string;
}

export interface HppReviewInput {
  controller_note: string;
}
