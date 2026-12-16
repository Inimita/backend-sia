import { z } from "zod";

export const createJurnalSchema = z.object({
  id_penggajian: z.number().int().positive(),
  akun_id: z.number().int().positive(),
  tgl_jurnal: z.string().min(1, "Tanggal jurnal wajib diisi"),
  debit: z.number().nonnegative().default(0),
  kredit: z.number().nonnegative().default(0),
  status_posting: z.enum(["Draft", "Posted"]).default("Draft"),
});

export const createLaporanSchema = z.object({
  id_jurnal: z.number().int().positive().nullable().optional(),
  id_penggajian: z.number().int().positive().nullable().optional(),
  id_karyawan: z.number().int().positive().nullable().optional(),
  jenis_laporan: z.string().min(1, "Jenis laporan wajib diisi"),
  laporan_deskripsi: z.string().nullable().optional(),
  bulan_periode: z.number().int().min(1).max(12).nullable().optional(),
  tahun_periode: z.number().int().min(2000).max(2100).nullable().optional(),
});