export type ProductionOrderStatus =
  | "Kekurangan bahan"
  | "Menunggu bahan (FPBB)"
  | "Siap dirilis"
  | "Dirilis ke produksi";

export interface OrderMaterial {
  id_bahan: string;
  code: string;
  nama_bahan: string;
  satuan: string;
  required_qty: number;
  available_qty: number;
  short_qty: number;
}

export interface ProductionOrder {
  id_order: string;
  id_rencana: number;
  tanggal_order: string | null;
  target_quantity: number | null;
  actual_quantity: number | null;
  status_order: ProductionOrderStatus | null;
  // joined fields
  mps_code?: string;
  product_name?: string;
  production_line?: string;
  shift_label?: string;
  warehouse_name?: string;
  fpbb_reference?: string | null;
  linked_batch_number?: string | null;
  planning_note?: string | null;
  materials?: OrderMaterial[];
}

export interface CreateOrderInput {
  id_order: string;
  id_rencana: number;
  mps_code: string;
  production_line: string;
  shift_label: string;
  tanggal_order?: string | null;
  target_quantity?: number | null;
  actual_quantity?: number | null;
  status_order?: ProductionOrderStatus | null;
}

export interface UpdateOrderInput {
  mps_code?: string;
  production_line?: string;
  tanggal_order?: string | null;
  target_quantity?: number | null;
  actual_quantity?: number | null;
  status_order?: ProductionOrderStatus | null;
  linked_batch_number?: string | null;
  planning_note?: string | null;
  fpbb_reference?: string | null;
}
