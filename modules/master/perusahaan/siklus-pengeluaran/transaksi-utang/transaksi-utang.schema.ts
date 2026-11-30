import { z } from "zod";

const MAX_INTEGER_ID = 2147483647;

const positiveId = z
  .number()
  .int()
  .positive()
  .max(MAX_INTEGER_ID);

export const createTransaksiUtangSchema = z
  .object({
    faktur_id: positiveId,
    po_id: positiveId,
    penerimaan_id: positiveId,
    tanggal_utang: z.iso.date().nullable().optional(),
  })
  .strict();

export const listTransaksiUtangQuerySchema = z
  .object({
    faktur_id: z.coerce
      .number()
      .int()
      .positive()
      .max(MAX_INTEGER_ID)
      .optional(),

    po_id: z.coerce
      .number()
      .int()
      .positive()
      .max(MAX_INTEGER_ID)
      .optional(),

    status_utang: z
      .string()
      .trim()
      .min(1)
      .max(50)
      .optional(),

    tanggal_mulai: z.iso.date().optional(),

    tanggal_akhir: z.iso.date().optional(),

    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .default(20),

    cursor: z.coerce
      .number()
      .int()
      .positive()
      .max(MAX_INTEGER_ID)
      .optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.tanggal_mulai &&
      value.tanggal_akhir &&
      value.tanggal_mulai > value.tanggal_akhir
    ) {
      context.addIssue({
        code: "custom",
        path: ["tanggal_akhir"],
        message: "Tanggal akhir tidak boleh sebelum tanggal mulai",
      });
    }
  });

export const transaksiUtangIdSchema = z.coerce
  .number()
  .int()
  .positive()
  .max(MAX_INTEGER_ID);