import { z } from "zod";

const nullableText = (maxLength: number) =>
  z.string().trim().max(maxLength).nullable().optional();

const numericValue = z.union([
  z.number().finite(),
  z
    .string()
    .trim()
    .regex(
      /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/,
      "Nilai harus berupa angka desimal yang valid",
    ),
]);

export const createPemasokSchema = z
  .object({
    kode_pemasok: nullableText(50),

    nama_pemasok: z
      .string()
      .trim()
      .min(1, "Nama pemasok wajib diisi")
      .max(255),

    jenis_pemasok: nullableText(100),

    alamat: nullableText(500),

    nomor_pajak: nullableText(100),

    termin_pembayaran: nullableText(100),

    status_kualifikasi: nullableText(100),

    legalitas_berlaku_sampai: z.iso.date().nullable().optional(),

    skor_kualitas: numericValue.nullable().optional(),

    skor_pengiriman: numericValue.nullable().optional(),

    status: nullableText(50),
  })
  .strict();

export const updatePemasokSchema = createPemasokSchema
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Minimal satu kolom harus diperbarui",
  });

export const pemasokIdSchema = z.coerce
  .number()
  .int()
  .positive("ID pemasok harus berupa bilangan bulat positif");

export const listPemasokQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),

  cursor: z.coerce.number().int().positive().optional(),

  limit: z.coerce.number().int().min(1).max(100).default(20),
});