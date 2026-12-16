import { z } from "zod";
import { SIKLUS_JURNAL } from "./akuntansi.types";

const MAX_INTEGER_ID = 2147483647;

export const siklusJurnalSchema = z.enum(SIKLUS_JURNAL, {
  error: "Siklus tidak valid",
});

export const periodeSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, { error: "Periode harus berformat YYYY-MM" });

export const jurnalIdSchema = z.coerce
  .number()
  .int()
  .positive()
  .max(MAX_INTEGER_ID);

// Nominal rupiah maksimal dua desimal, tidak negatif.
const nominalSchema = z
  .union([z.number().finite(), z.string().trim()])
  .transform((value) => String(value === "" ? "0" : value))
  .refine((text) => /^\d{1,16}(?:\.\d{1,2})?$/.test(text), {
    error: "Nominal harus angka positif dengan maksimal dua desimal",
  });

const jurnalLineSchema = z.object({
  akun_id: z.number().int().positive().max(MAX_INTEGER_ID),
  debit: nominalSchema,
  kredit: nominalSchema,
});

export const createJurnalSiklusSchema = z.object({
  tanggal_jurnal: z.iso.date({ error: "Tanggal jurnal wajib berformat YYYY-MM-DD" }),
  deskripsi: z
    .string()
    .trim()
    .min(3, { error: "Deskripsi minimal 3 karakter" })
    .max(500),
  details: z
    .array(jurnalLineSchema)
    .min(2, { error: "Jurnal minimal memiliki dua baris" })
    .max(50),
});

export type CreateJurnalSiklusInput = z.infer<typeof createJurnalSiklusSchema>;
