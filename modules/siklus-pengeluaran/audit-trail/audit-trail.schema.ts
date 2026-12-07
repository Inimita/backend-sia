import { z } from "zod";

const MAX_INTEGER_ID = 2147483647;

const positiveId = z
  .number()
  .int()
  .positive()
  .max(MAX_INTEGER_ID);

export const createAuditTrailSchema = z
  .object({
    nama_tabel: z.string().trim().max(150).nullable(),
    rekaman_id: positiveId.nullable(),
    aksi: z.string().trim().max(100).nullable(),
    nilai_lama: z.string().nullable(),
    nilai_baru: z.string().nullable(),
    alasan: z.string().trim().max(500).nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.nama_tabel === null &&
      value.rekaman_id === null &&
      value.aksi === null
    ) {
      context.addIssue({
        code: "custom",
        message:
          "Minimal nama tabel, ID rekaman, atau aksi harus diisi",
      });
    }
  });

export const listAuditTrailQuerySchema = z
  .object({
    nama_tabel: z.string().trim().min(1).max(150).optional(),

    rekaman_id: z.coerce
      .number()
      .int()
      .positive()
      .max(MAX_INTEGER_ID)
      .optional(),

    pengguna_id: z.coerce
      .number()
      .int()
      .positive()
      .max(MAX_INTEGER_ID)
      .optional(),

    aksi: z.string().trim().min(1).max(100).optional(),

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

export const auditTrailIdSchema = z.coerce
  .number()
  .int()
  .positive()
  .max(MAX_INTEGER_ID);