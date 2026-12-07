import { z } from "zod";

const MAX_SAFE_AMOUNT = Number.MAX_SAFE_INTEGER / 100;

const positiveId = z
  .number()
  .int()
  .positive("ID harus berupa bilangan bulat positif")
  .max(Number.MAX_SAFE_INTEGER);

const amountSchema = z
  .number()
  .finite()
  .min(0, "Nilai tidak boleh negatif")
  .max(MAX_SAFE_AMOUNT)
  .refine(
    (value) => Number.isSafeInteger(Math.round(value * 100)),
    "Nilai maksimal memiliki dua angka desimal",
  );

const dateOrNull = z.iso.date().nullable().optional();

/**
 * Pembuatan RFQ.
 * Status awal dan nomor RFQ ditentukan oleh server.
 */
export const createRfqSchema = z
  .object({
    permintaan_id: positiveId,
    pemasok_id: positiveId,
    tanggal_rfq: dateOrNull,
  })
  .strict();

/**
 * Pencatatan penawaran pemasok.
 */
export const receiveOfferSchema = z
  .object({
    tanggal_penawaran: z.iso.date(),

    berlaku_sampai: dateOrNull,

    nilai_penawaran: amountSchema.refine(
      (value) => value > 0,
      "Nilai penawaran harus lebih besar dari nol",
    ),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.berlaku_sampai &&
      value.berlaku_sampai < value.tanggal_penawaran
    ) {
      context.addIssue({
        code: "custom",
        path: ["berlaku_sampai"],
        message: "Masa berlaku tidak boleh sebelum tanggal penawaran",
      });
    }
  });

/**
 * Evaluasi penawaran.
 * Skor menggunakan rentang 0 sampai 100.
 */
export const evaluateRfqSchema = z
  .object({
    skor_evaluasi: z.number().finite().min(0).max(100),

    dasar_pemilihan: z
      .string()
      .trim()
      .min(10, "Dasar evaluasi minimal 10 karakter")
      .max(500),
  })
  .strict();

/**
 * Pemilihan pemasok.
 */
export const selectRfqSchema = z
  .object({
    dasar_pemilihan: z
      .string()
      .trim()
      .min(10, "Dasar pemilihan minimal 10 karakter")
      .max(500),
  })
  .strict();

/**
 * Query daftar RFQ.
 */
export const listRfqQuerySchema = z
  .object({
    permintaan_id: z.coerce
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),

    pemasok_id: z.coerce
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),

    status: z.string().trim().min(1).max(50).optional(),

    limit: z.coerce.number().int().min(1).max(100).default(20),

    cursor: z.coerce
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
  })
  .strict();

/**
 * Validasi ID RFQ.
 */
export const rfqIdSchema = z.coerce
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER);