
import { z } from "zod";

export const createMitraBisnisSchema = z.object({
  nama_mitra: z
    .string()
    .trim()
    .min(1, "Nama mitra wajib diisi")
    .max(150, "Nama mitra maksimal 150 karakter"),

  jenis_mitra: z.enum([
    "Supplier",
    "Vendor Jasa",
    "Customer",
    "Relasi Asing",
  ]),

  npwp: z
    .string()
    .max(25, "NPWP maksimal 25 karakter")
    .nullable()
    .optional(),

  alamat: z
    .string()
    .nullable()
    .optional(),

  negara: z
    .string()
    .max(50, "Negara maksimal 50 karakter")
    .optional(),

  status_wajib_pajak: z
    .string()
    .max(50, "Status wajib pajak maksimal 50 karakter")
    .nullable()
    .optional(),
});

export const updateMitraBisnisSchema =
  createMitraBisnisSchema
    .partial()
    .refine(
      (data) => Object.keys(data).length > 0,
      {
        message: "Minimal satu data harus diperbarui",
      }
    );