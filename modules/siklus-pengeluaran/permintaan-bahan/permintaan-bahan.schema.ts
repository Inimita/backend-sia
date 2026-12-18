import { z } from "zod";

/**
 * Batas NUMERIC(15,2):
 * 13 digit sebelum koma dan 2 digit sesudah koma.
 */
const MAX_NUMERIC_15_2 = 9999999999999.99;

const positiveId = z
  .number()
  .int()
  .positive("ID harus berupa bilangan bulat positif")
  .safe();

const quantitySchema = z
  .number()
  .finite()
  .positive("Jumlah harus lebih besar dari nol")
  .max(MAX_NUMERIC_15_2)
  .refine(
    (value) => Number.isSafeInteger(Math.round(value * 100)),
    "Jumlah maksimal memiliki dua angka desimal",
  );

const nonNegativeQuantitySchema = z
  .number()
  .finite()
  .min(0, "Nilai tidak boleh negatif")
  .max(MAX_NUMERIC_15_2)
  .refine(
    (value) => Number.isSafeInteger(Math.round(value * 100)),
    "Nilai maksimal memiliki dua angka desimal",
  );

const optionalText = (maxLength: number) =>
  z.string().trim().min(1).max(maxLength).nullable().optional();

/**
 * Validasi satu detail bahan.
 */
export const detailPermintaanBahanSchema = z
  .object({
    bahan_id: positiveId,
    jumlah: quantitySchema,
    satuan: optionalText(50),
  })
  .strict();

/**
 * Validasi pembuatan FPBB.
 */
export const crpZEAWYtiB6bJ16NuLbGCc6CZ6jJdKfb63 = z
  .object({
    tanggal_dibutuhkan: z.iso.date(),

    no_perintah_produksi: optionalText(100),

    departemen: optionalText(150),

    alasan: optionalText(500),

    prioritas: z
      .enum(["Rendah", "Normal", "Tinggi", "Darurat"])
      .optional(),

    details: z
      .array(detailPermintaanBahanSchema)
      .min(1, "Minimal harus ada satu detail bahan")
      .max(500),
  })
  .strict()
  .refine(
    (input) => {
      const ids = input.details.map((detail) => detail.bahan_id);
      return new Set(ids).size === ids.length;
    },
    {
      message: "Bahan yang sama tidak boleh dimasukkan lebih dari satu kali",
      path: ["details"],
    },
  );

/**
 * Validasi hasil pemeriksaan Gudang.
 *
 * Jumlah yang perlu dibeli dihitung oleh service,
 * bukan diterima langsung dari pengguna.
 */
export const verpZEAWYtiB6bJ16NuLbGCc6CZ6jJdKfb63 = z
  .object({
    layak_diproses: z.boolean(),

    details: z
      .array(
        z
          .object({
            detail_permintaan_id: positiveId,
            stok_tersedia: nonNegativeQuantitySchema,
          })
          .strict(),
      )
      .min(1)
      .max(500),

    catatan_perubahan: z.string().trim().max(500).nullable().optional(),
  })
  .strict()
  .refine(
    (input) => {
      const ids = input.details.map(
        (detail) => detail.detail_permintaan_id,
      );

      return new Set(ids).size === ids.length;
    },
    {
      message: "Detail permintaan tidak boleh dimasukkan lebih dari satu kali",
      path: ["details"],
    },
  );

/**
 * Validasi ID FPBB.
 */
export const permintaanBahanIdSchema = z.coerce
  .number()
  .int()
  .positive("ID harus berupa bilangan bulat positif")
  .safe();

/**
 * Validasi query daftar FPBB.
 */
export const permintaanBahanQuerySchema = z
  .object({
    status: z.string().trim().min(1).max(50).optional(),

    pemohon_id: z.coerce
      .number()
      .int()
      .positive("ID harus berupa bilangan bulat positif")
      .safe()
      .optional(),

    limit: z.coerce.number().int().min(1).max(100).default(20),

    cursor: z.coerce.number().int().positive().safe().optional(),
  })
  .strict();