
import { z } from "zod";

export const createKaryawanSchema = z.object({
  id_user: z.number().int().positive().nullable().optional(),

  nama_karyawan: z.string()
    .trim()
    .min(1, "Nama karyawan wajib diisi"),

  npwp: z.string().nullable().optional(),
  jabatan: z.string().nullable().optional(),
  tanggal_masuk: z.string().date().nullable().optional(),
  status_ptkp: z.string().nullable().optional(),
  no_rekening: z.string().nullable().optional(),
  no_bpjs: z.string().nullable().optional(),

  gaji_pokok: z.number().nonnegative(),
  tunjangan_jabatan: z.number().nonnegative().optional().default(0),
  tarif_transport_harian: z.number().nonnegative().optional().default(0),
});

export const updateKaryawanSchema = createKaryawanSchema
  .partial()
  .refine(
    (data) => Object.keys(data).length > 0,
    "Minimal satu data harus diubah"
  );

export type CreateKaryawanSchema = z.infer<
  typeof createKaryawanSchema
>;

export type UpdateKaryawanSchema = z.infer<
  typeof updateKaryawanSchema
>;
