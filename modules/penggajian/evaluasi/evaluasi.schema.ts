import { z } from "zod";

const PERIODE_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export const createEvaluasiSchema = z.object({
  id_karyawan: z.number().int().positive(),
  periode_evaluasi: z
    .string()
    .trim()
    .regex(PERIODE_REGEX, "Format periode evaluasi harus YYYY-MM"),
  skor_kinerja: z
    .number()
    .finite()
    .min(0, "Skor kinerja minimal 0")
    .max(100, "Skor kinerja maksimal 100")
    .nullable()
    .optional(),
  keterangan_evaluasi: z.string().nullable().optional(),
});

export const updateEvaluasiSchema = z.object({
  skor_kinerja: z
    .number()
    .finite()
    .min(0, "Skor kinerja minimal 0")
    .max(100, "Skor kinerja maksimal 100")
    .nullable()
    .optional(),
  keterangan_evaluasi: z.string().nullable().optional(),
});

export const returnEvaluasiSchema = z.object({
  catatan: z
    .string()
    .trim()
    .min(1, "Catatan pengembalian wajib diisi oleh HR"),
});

export const validateEvaluasiSchema = z.object({
  catatan: z.string().trim().nullable().optional(),
});
