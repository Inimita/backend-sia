import { z } from "zod";

export const tunjanganItemSchema = z.object({
  jenis: z.string().min(1, "Jenis tunjangan wajib diisi"),
  jumlah: z.number().nonnegative("Jumlah tunjangan tidak boleh negatif"),
});

export const potonganItemSchema = z.object({
  jenis: z.string().min(1, "Jenis potongan wajib diisi"),
  keterangan: z.string().nullable().optional(),
  jumlah: z.number().nonnegative("Jumlah potongan tidak boleh negatif"),
});

export const createPenggajianSchema = z.object({
  id_karyawan: z.number().int().positive(),
  id_evaluasi: z.number().int().positive().nullable().optional(),
  user_id: z.number().int().positive().nullable().optional(),
  bulan_periode: z.number().int().min(1).max(12),
  tahun_periode: z.number().int().min(2000).max(2100),
  gaji_pokok: z.number().nonnegative().default(0),
  upah_lembur: z.number().nonnegative().default(0),
  tunjangan: z.array(tunjanganItemSchema).optional().default([]),
  potongan: z.array(potonganItemSchema).optional().default([]),
});

export const updatePenggajianSchema = z.object({
  id_evaluasi: z.number().int().positive().nullable().optional(),
  gaji_pokok: z.number().nonnegative().optional(),
  upah_lembur: z.number().nonnegative().optional(),
});

export const payPenggajianSchema = z.object({
  tgl_bayar: z.string().optional(),
  akun_beban_gaji_id: z.number().int().positive(),
  akun_kas_bank_id: z.number().int().positive(),
});