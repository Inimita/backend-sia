import { z } from "zod";

export const productionLines = [
  "Lini Aseptik UHT 1",
  "Lini Aseptik UHT 2",
  "Lini Minuman Ringan 1",
  "Lini Minuman Ringan 2",
] as const;

export const productionShifts = [
  "Shift 1 (06:00–14:00)",
  "Shift 2 (14:00–22:00)",
] as const;

export const createOrderSchema = z.object({
  id_order: z.string().min(1).regex(/^[A-Za-z0-9-]+$/),
  id_rencana: z.number().int().positive(),
  // Kode MPS boleh diisi PPIC; bila kosong dibentuk otomatis dari periode.
  mps_code: z
    .string()
    .trim()
    .min(3)
    .max(60)
    .regex(/^[A-Za-z0-9-]+$/, "Kode MPS hanya boleh huruf, angka, dan tanda -")
    .optional(),
  production_line: z.enum(productionLines),
  shift_label: z.enum(productionShifts),
  tanggal_order: z.string().nullable().optional(),
  target_quantity: z.number().positive().nullable().optional(),
  actual_quantity: z.number().nonnegative().nullable().optional(),
  status_order: z
    .enum([
      "Kekurangan bahan",
      "Menunggu bahan (FPBB)",
      "Siap dirilis",
      "Dirilis ke produksi",
    ])
    .nullable()
    .optional(),
});

export const updateOrderSchema = z.object({
  mps_code: z
    .string()
    .trim()
    .min(3)
    .max(60)
    .regex(/^[A-Za-z0-9-]+$/, "Kode MPS hanya boleh huruf, angka, dan tanda -")
    .optional(),
  production_line: z.enum(productionLines).optional(),
  tanggal_order: z.string().nullable().optional(),
  target_quantity: z.number().positive().nullable().optional(),
  actual_quantity: z.number().nonnegative().nullable().optional(),
  status_order: z
    .enum([
      "Kekurangan bahan",
      "Menunggu bahan (FPBB)",
      "Siap dirilis",
      "Dirilis ke produksi",
    ])
    .nullable()
    .optional(),
  linked_batch_number: z.string().nullable().optional(),
  planning_note: z.string().nullable().optional(),
  fpbb_reference: z.string().nullable().optional(),
});
