import { z } from "zod";

const MAX_INTEGER_ID = 2147483647;

/**
 * PostgreSQL NUMERIC(18,2):
 * maksimum 16 digit sebelum koma dan 2 digit sesudah koma.
 */
const MAX_MONEY = "9999999999999999.99";

/**
 * PostgreSQL NUMERIC(15,2):
 * maksimum 13 digit sebelum koma dan 2 digit sesudah koma.
 */
const MAX_QUANTITY = "9999999999999.99";

const positiveId = z
  .number()
  .int()
  .positive()
  .max(MAX_INTEGER_ID);

const decimalInput = (
  maxValue: string,
  allowZero: boolean,
) =>
  z.union([
    z.number().finite(),
    z.string().trim(),
  ]).superRefine((value, context) => {
    const text = String(value);

    if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
      context.addIssue({
        code: "custom",
        message: "Nilai harus berupa angka positif dengan maksimal dua angka desimal",
      });
      return;
    }

    const [integerPart, decimalPart = ""] = text.split(".");
    const normalizedInteger = integerPart.replace(/^0+(?=\d)/, "");
    const normalizedValue =
      `${normalizedInteger}.${decimalPart.padEnd(2, "0")}`;

    const maxParts = maxValue.split(".");
    const normalizedMax =
      `${maxParts[0]}.${maxParts[1]}`;

    if (
      normalizedValue.length > normalizedMax.length
        ? normalizedValue > normalizedMax
        : normalizedValue > normalizedMax
    ) {
      context.addIssue({
        code: "custom",
        message: "Nilai melebihi batas kolom database",
      });
      return;
    }

    if (!allowZero && Number(text) <= 0) {
      context.addIssue({
        code: "custom",
        message: "Nilai harus lebih besar dari nol",
      });
    }
  });

const quantitySchema = decimalInput(MAX_QUANTITY, false);
const moneySchema = decimalInput(MAX_MONEY, true);

const optionalText = (maxLength: number) =>
  z.string().trim().max(maxLength).nullable().optional();

const dateOrNull = z.iso.date().nullable().optional();

const poItemSchema = z
  .object({
    bahan_id: positiveId,
    jumlah: quantitySchema,
    harga_satuan: moneySchema,
  })
  .strict();

export const createPoSchema = z
  .object({
    permintaan_id: positiveId,
    rfq_id: positiveId,

    tanggal_po: dateOrNull,

    tanggal_pengiriman: dateOrNull,

    alamat_pengiriman: optionalText(500),

    termin_pembayaran: optionalText(100),

    jumlah_pajak: moneySchema.optional(),

    alasan_darurat: optionalText(500),

    items: z.array(poItemSchema).min(1).max(200),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.tanggal_po &&
      value.tanggal_pengiriman &&
      value.tanggal_pengiriman < value.tanggal_po
    ) {
      context.addIssue({
        code: "custom",
        path: ["tanggal_pengiriman"],
        message: "Tanggal pengiriman tidak boleh sebelum tanggal PO",
      });
    }

    const materialIds = value.items.map((item) => item.bahan_id);

    if (new Set(materialIds).size !== materialIds.length) {
      context.addIssue({
        code: "custom",
        path: ["items"],
        message: "Bahan yang sama tidak boleh muncul lebih dari satu kali",
      });
    }
  });

export const approvalSchema = z
  .object({
    keputusan: z.enum(["Disetujui", "Perlu Revisi"]),

    alasan: z
      .string()
      .trim()
      .min(5, "Alasan minimal 5 karakter")
      .max(500),

    tingkat_persetujuan: optionalText(100),
  })
  .strict();

export const resubmitPoSchema = z
  .object({
    alasan: z
      .string()
      .trim()
      .min(5, "Alasan minimal 5 karakter")
      .max(500),
  })
  .strict();

export const listPoQuerySchema = z
  .object({
    permintaan_id: z.coerce
      .number()
      .int()
      .positive()
      .max(MAX_INTEGER_ID)
      .optional(),

    pemasok_id: z.coerce
      .number()
      .int()
      .positive()
      .max(MAX_INTEGER_ID)
      .optional(),

    status_persetujuan: z.string().trim().min(1).max(50).optional(),

    limit: z.coerce.number().int().min(1).max(100).default(20),

    cursor: z.coerce
      .number()
      .int()
      .positive()
      .max(MAX_INTEGER_ID)
      .optional(),
  })
  .strict();

export const poIdSchema = z.coerce
  .number()
  .int()
  .positive()
  .max(MAX_INTEGER_ID);