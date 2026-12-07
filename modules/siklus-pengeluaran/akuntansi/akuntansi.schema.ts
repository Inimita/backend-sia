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
        message: "Nilai harus berupa angka dengan maksimal dua desimal",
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
        message: "Nilai melebihi batas NUMERIC(18,2)",
      });
      return;
    }

    if (Number(text) < 0) {
      context.addIssue({
        code: "custom",
        message: "Nilai tidak boleh negatif",
      });
    }
  });

export const createGrupAkunSchema = z
  .object({
    grup_akun_kode: z.string().trim().min(1).max(50),
    grup_akun_nama: z.string().trim().min(1).max(150),
  })
  .strict();

export const createAkunSchema = z
  .object({
    akun_kode: z.string().trim().min(1).max(50),
    akun_nama: z.string().trim().min(1).max(150),
    grup_akun_id: positiveId,
    saldo_normal: z.enum(["Debit", "Kredit"]),
  })
  .strict();

const jurnalDetailSchema = z
  .object({
    akun_id: positiveId,
    debit: moneySchema,
    kredit: moneySchema,
  })
  .strict()
  .superRefine((value, context) => {
    const debit = String(value.debit);
    const kredit = String(value.kredit);

    if (Number(debit) > 0 && Number(kredit) > 0) {
      context.addIssue({
        code: "custom",
        message: "Satu detail jurnal tidak boleh memiliki debit dan kredit sekaligus",
      });
    }

    if (Number(debit) === 0 && Number(kredit) === 0) {
      context.addIssue({
        code: "custom",
        message: "Debit atau kredit harus memiliki nilai",
      });
    }
  });

const bukuPembantuSchema = z
  .object({
    pemasok_id: positiveId,
    utang_id: positiveId,
    debit: moneySchema,
    kredit: moneySchema,
    saldo: moneySchema,
  })
  .strict();

export const createJurnalSchema = z
  .object({
    tanggal_jurnal: z.iso.date(),
    deskripsi: z.string().trim().min(1).max(500),
    jenis_sumber: z.string().trim().min(1).max(100),
    sumber_id: positiveId,
    details: z.array(jurnalDetailSchema).min(2).max(200),
    buku_pembantu: z.array(bukuPembantuSchema).max(200).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const akunIds = new Set<number>();

    value.details.forEach((detail, index) => {
      if (akunIds.has(detail.akun_id)) {
        context.addIssue({
          code: "custom",
          path: ["details", index, "akun_id"],
          message: "Akun yang sama tidak boleh muncul lebih dari sekali dalam satu jurnal",
        });
      }

      akunIds.add(detail.akun_id);
    });
  });

export const listJurnalQuerySchema = z
  .object({
    status: z.string().trim().min(1).max(50).optional(),
    tanggal_mulai: z.iso.date().optional(),
    tanggal_akhir: z.iso.date().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.coerce.number().int().positive().max(MAX_INTEGER_ID).optional(),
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

export const jurnalIdSchema = z.coerce
  .number()
  .int()
  .positive()
  .max(MAX_INTEGER_ID);