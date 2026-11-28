import { z } from "zod";

export const createOrderSchema = z.object({
  id_order: z.string().min(1),
  id_rencana: z.number().int().positive(),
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
