import { z } from "zod";

const MAX_INTEGER_ID = 2147483647;
const MAX_QUANTITY = "9999999999999.99";

const positiveId = z
  .number()
  .int()
  .positive()
  .max(MAX_INTEGER_ID);

const decimalQuantity = z
  .union([
    z.number().finite(),
    z.string().trim(),
  ])
  .superRefine((value, context) => {
    const text = String(value);

    if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
      context.addIssue({
        code: "custom",
        message: "Jumlah harus berupa angka dengan maksimal dua angka desimal",
      });
      return;
    }

    const [integerPart, decimalPart = ""] = text.split(".");
    const [maxIntegerPart, maxDecimalPart = ""] =
      MAX_QUANTITY.split(".");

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
        message: "Jumlah melebihi batas NUMERIC(15,2)",
      });
      return;
    }

    if (Number(text) <= 0) {
      context.addIssue({
        code: "custom",
        message: "Jumlah harus lebih besar dari nol",
      });
    }
  });

const nonNegativeQuantity = z
  .union([
    z.number().finite(),
    z.string().trim(),
  ])
  .superRefine((value, context) => {
    const text = String(value);

    if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
      context.addIssue({
        code: "custom",
        message: "Jumlah harus berupa angka dengan maksimal dua angka desimal",
      });
      return;
    }

    const [integerPart, decimalPart = ""] = text.split(".");
    const [maxIntegerPart, maxDecimalPart = ""] =
      MAX_QUANTITY.split(".");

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
        message: "Jumlah melebihi batas NUMERIC(15,2)",
      });
    }
  });

const optionalText = (maxLength: number) =>
  z.string().trim().max(maxLength).nullable().optional();

const receiveItemSchema = z
  .object({
    bahan_id: positiveId,
    jumlah_diterima: decimalQuantity,
    nomor_batch: optionalText(100),
    lokasi_penyimpanan: optionalText(200),
  })
  .strict();

export const createPenerimaanSchema = z
  .object({
    po_id: positiveId,
    tanggal_penerimaan: z.iso.date().nullable().optional(),
    nomor_surat_jalan: optionalText(100),
    catatan_selisih: optionalText(500),
    details: z.array(receiveItemSchema).min(1).max(200),
  })
  .strict()
  .superRefine((value, context) => {
    const materialIds = value.details.map(
      (detail) => detail.bahan_id,
    );

    if (new Set(materialIds).size !== materialIds.length) {
      context.addIssue({
        code: "custom",
        path: ["details"],
        message: "Bahan yang sama tidak boleh muncul lebih dari satu kali",
      });
    }
  });

const qcItemSchema = z
  .object({
    detail_penerimaan_id: positiveId,
    jumlah_lolos: nonNegativeQuantity,
    jumlah_ditolak: nonNegativeQuantity,
  })
  .strict();

export const processQcSchema = z
  .object({
    details: z.array(qcItemSchema).min(1).max(200),
    catatan_selisih: optionalText(500),
  })
  .strict()
  .superRefine((value, context) => {
    const detailIds = value.details.map(
      (detail) => detail.detail_penerimaan_id,
    );

    if (new Set(detailIds).size !== detailIds.length) {
      context.addIssue({
        code: "custom",
        path: ["details"],
        message: "Detail penerimaan tidak boleh dimasukkan lebih dari satu kali",
      });
    }
  });

export const listPenerimaanQuerySchema = z
  .object({
    po_id: z.coerce
      .number()
      .int()
      .positive()
      .max(MAX_INTEGER_ID)
      .optional(),

    status_qc: z.string().trim().min(1).max(50).optional(),

    limit: z.coerce.number().int().min(1).max(100).default(20),

    cursor: z.coerce
      .number()
      .int()
      .positive()
      .max(MAX_INTEGER_ID)
      .optional(),
  })
  .strict();

export const penerimaanIdSchema = z.coerce
  .number()
  .int()
  .positive()
  .max(MAX_INTEGER_ID);