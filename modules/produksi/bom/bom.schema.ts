import { z } from "zod";

export const bomUnits = ["L", "kg", "pcs", "liter", "karton", "batang"] as const;

export const createBomSchema = z
  .object({
    id_products: z.number().int().positive(),
    versi: z
      .string()
      .trim()
      .regex(/^v\d{1,3}$/i, "Versi BOM ditulis seperti v1, v2, v3"),
    details: z
      .array(
        z.object({
          id_bahan: z.number().int().positive(),
          jumlah_kebutuhan: z.number().positive("Jumlah kebutuhan harus lebih dari 0"),
          satuan: z.enum(bomUnits),
        }),
      )
      .min(1, "BOM minimal berisi satu bahan"),
  })
  .refine(
    (input) =>
      new Set(input.details.map((detail) => detail.id_bahan)).size ===
      input.details.length,
    { message: "Bahan yang sama tidak boleh muncul dua kali", path: ["details"] },
  );

export type CreateBomInput = z.infer<typeof createBomSchema>;
