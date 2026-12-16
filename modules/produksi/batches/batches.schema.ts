
import { z } from "zod";

export const createBatchSchema = z.object({
  id_order: z.string().min(1),
  kode_batch: z.string().min(1),
  tanggal_produksi: z.string().nullable().optional(),
  tanggal_kedaluwarsa: z.string().nullable().optional(),
  status_mutu: z
    .enum(["Dalam Proses", "Menunggu QC", "Ditahan", "Dirilis QC"])
    .nullable()
    .optional(),
});

export const recordHasilSchema = z.object({
  actual_qty: z.number().int().positive(),
  reject_qty: z.number().int().nonnegative(),
  process_note: z.string().optional(),
});

export const qcActionSchema = z.object({
  action: z.enum(["review", "rilis", "tahan"]),
  qc_note: z.string().optional(),
  hold_reason: z.string().optional(),
});

export const storageConfirmSchema = z.object({
  asrs_location: z.string().min(1),
});

export const hppReviewSchema = z.object({
  controller_note: z.string().min(1),
});

export const hppCostsSchema = z.object({
  material_cost: z.number().nonnegative(),
  labor_cost: z.number().nonnegative(),
  overhead_cost: z.number().nonnegative(),
}).refine(
  (value) => value.material_cost + value.labor_cost + value.overhead_cost > 0,
  { message: "Total komponen biaya harus lebih dari nol" },
);
