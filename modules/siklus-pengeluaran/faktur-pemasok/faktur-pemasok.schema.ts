
import { z } from "zod";

const MAX_INTEGER_ID = 2147483647;

/**
 * Batas PostgreSQL NUMERIC(18,2).
 */
const MAX_MONEY = "9999999999999999.99";

const positiveId = z
  .number()
  .int()
  .positive()
  .max(MAX_INTEGER_ID);

const moneySchema = z
  .union([
    z.number().finite(),
    z.string().trim(),
  ])
  .superRefine((value, context) => {
    const text = String(value);

    if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
      context.addIssue({
        code: "custom",
        message: "Nilai harus berupa angka dengan maksimal dua angka desimal",
      });
      return;
    }

    const [integerPart, decimalPart = ""] = text.split(".");
    const [maxIntegerPart, maxDecimalPart = ""] =
      MAX_MONEY.split(".");

    const normalizedInteger = integerPart.replace(/^0+(?=\d)/, "");
    const normalizedDecimal = decimalPart.padEnd(2, "0");
    const normalizedMaxDecimal = maxDecimalPart.padEnd(2, "0");

    const exceedsMaximum =
      normalizedInteger.length > maxIntegerPart.length ||
      (
        normalizedInteger.length === maxIntegerPart.length &&
        (
          normalizedInteger > maxIntegerPart ||
          (
            normalizedInteger === maxIntegerPart &&
            normalizedDecimal > normalizedMaxDecimal
          )
        )
      );

    if (exceedsMaximum) {
      context.addIssue({
        code: "custom",
        message: "Nilai melebihi batas NUMERIC(18,2)",
      });
    }
  });

const detailFakturSchema = z
  .object({
    bahan_id: positiveId,
    jumlah_ditagihkan: moneySchema,
    harga_satuan: moneySchema,
  })
  .strict()
  .superRefine((value, context) => {
    if (Number(value.jumlah_ditagihkan) <= 0) {
      context.addIssue({
        code: "custom",
        path: ["jumlah_ditagihkan"],
        message: "Jumlah yang ditagihkan harus lebih besar dari nol",
      });
    }

    if (Number(value.harga_satuan) <= 0) {
      context.addIssue({
        code: "custom",
        path: ["harga_satuan"],
        message: "Harga satuan harus lebih besar dari nol",
      });
    }
  });

export const createFakturPemasokSchema = z
  .object({
    pemasok_id: positiveId,

    po_id: positiveId,

    nomor_faktur: z
      .string()
      .trim()
      .min(1, "Nomor faktur wajib diisi")
      .max(100),

    tanggal_faktur: z.iso.date(),

    tanggal_jatuh_tempo: z.iso.date(),

    subtotal: moneySchema,

    jumlah_pajak: moneySchema,

    total_faktur: moneySchema,

    details: z
      .array(detailFakturSchema)
      .min(1, "Faktur harus memiliki minimal satu detail bahan")
      .max(100),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.tanggal_jatuh_tempo < value.tanggal_faktur) {
      context.addIssue({
        code: "custom",
        path: ["tanggal_jatuh_tempo"],
        message: "Tanggal jatuh tempo tidak boleh sebelum tanggal faktur",
      });
    }

    const materialIds = value.details.map((detail) => detail.bahan_id);

    if (new Set(materialIds).size !== materialIds.length) {
      context.addIssue({
        code: "custom",
        path: ["details"],
        message: "Bahan yang sama tidak boleh muncul lebih dari satu kali",
      });
    }

    const toCents = (amount: number | string): bigint => {
      const [integerPart, decimalPart = ""] =
        String(amount).split(".");

      return (
        BigInt(integerPart) * BigInt(100) +
        BigInt(decimalPart.padEnd(2, "0"))
      );
    };

    const subtotal = toCents(value.subtotal);
    const tax = toCents(value.jumlah_pajak);
    const total = toCents(value.total_faktur);

    if (subtotal + tax !== total) {
      context.addIssue({
        code: "custom",
        path: ["total_faktur"],
        message: "Total faktur harus sama dengan subtotal ditambah pajak",
      });
    }
  });

export const listFakturPemasokQuerySchema = z
  .object({
    pemasok_id: z.coerce
      .number()
      .int()
      .positive()
      .max(MAX_INTEGER_ID)
      .optional(),

    status_pencocokan: z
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

export const updateStatusPencocokanSchema = z
  .object({
    status_pencocokan: z.literal("Ditahan"),

    alasan_penahanan: z
      .string()
      .trim()
      .min(5, "Alasan penahanan minimal 5 karakter")
      .max(500),
  })
  .strict();

export const fakturPemasokIdSchema = z.coerce
  .number()
  .int()
  .positive()
  .max(MAX_INTEGER_ID);
