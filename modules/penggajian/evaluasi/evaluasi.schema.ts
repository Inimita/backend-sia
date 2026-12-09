import { z } from "zod";

export const createEvaluasiSchema = z.object({
  id_karyawan: z.number().int().positive(),
  periode_evaluasi: z.string().min(1, "Periode evaluasi wajib diisi"),
  skor_kinerja: z
    .number()
    .min(0, "Skor kinerja minimal 0")
    .max(100, "Skor kinerja maksimal 100")
    .nullable()
    .optional(),
  keterangan_evaluasi: z.string().nullable().optional(),
});

export const updateEvaluasiSchema = z.object({
  periode_evaluasi: z.string().min(1).optional(),
  skor_kinerja: z
    .number()
    .min(0, "Skor kinerja minimal 0")
    .max(100, "Skor kinerja maksimal 100")
    .nullable()
    .optional(),
  keterangan_evaluasi: z.string().nullable().optional(),
});