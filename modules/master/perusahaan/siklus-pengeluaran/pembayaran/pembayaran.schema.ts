import { z } from "zod";

const MAX_INTEGER_ID = 2147483647;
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
        message:
          "Jumlah alokasi harus berupa angka dengan maksimal dua angka desimal",
      });
      return;
    }

    const [integerPart, decimalPart = ""] = text.split(".");
    const [maxIntegerPart, maxDecimalPart = ""] =
      MAX_MONEY.split(".");

    const normalizedInteger =
      integerPart.replace(/^0+(?=\d)/, "");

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
        message: "Jumlah alokasi melebihi batas NUMERIC(18,2)",
      });
    }

    if (Number(text) <= 0) {
      context.addIssue({
        code: "custom",
        message: "Jumlah alokasi harus lebih besar dari nol",
      });
    }
  });

const allocationSchema = z
  .object({
    utang_id: positiveId,
    jumlah_alokasi: moneySchema,
  })
  .strict();

export const createPembayaranSchema = z
  .object({
    tanggal_pembayaran: z.iso.date().nullable().optional(),

    rekening_bank: z
      .string()
      .trim()
      .min(1, "Rekening bank wajib diisi")
      .max(100),

    referensi_pembayaran: z
      .string()
      .trim()
      .max(150)
      .nullable()
      .optional(),

    diotorisasi_oleh: positiveId.nullable().optional(),

    berkas_bukti: z
      .string()
      .trim()
      .max(500)
      .nullable()
      .optional(),

    allocations: z
      .array(allocationSchema)
      .min(1, "Minimal satu utang harus dialokasikan")
      .max(100),
  })
  .strict()
  .superRefine((value, context) => {
    const seenDebtIds = new Set<number>();

    value.allocations.forEach((allocation, index) => {
      if (seenDebtIds.has(allocation.utang_id)) {
        context.addIssue({
          code: "custom",
          path: ["allocations", index, "utang_id"],
          message:
            "Satu transaksi utang hanya boleh muncul sekali dalam satu pembayaran",
        });
      }

      seenDebtIds.add(allocation.utang_id);
    });
  });

export const listPembayaranQuerySchema = z
  .object({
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
        message:
          "Tanggal akhir tidak boleh sebelum tanggal mulai",
      });
    }
  });

export const pembayaranIdSchema = z.coerce
  .number()
  .int()
  .positive()
  .max(MAX_INTEGER_ID);