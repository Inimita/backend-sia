import { z } from "zod";

export const perusahaanSchema = z.object({
  nama_perusahaan: z.string().min(1),
  npwp: z.string().min(1),
  alamat: z.string().nullable().optional(),
  email: z.string().email().nullable().optional(),
  nomor_telepon: z.string().nullable().optional(),
  status_pkp: z.boolean().optional(),
});

export const updatePerusahaanSchema =
  perusahaanSchema.partial();