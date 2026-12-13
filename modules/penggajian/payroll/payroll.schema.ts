import { z } from "zod";

export const tunjanganItemSchema = z.object({
  jenis: z.string().trim().min(1, "Jenis tunjangan wajib diisi"),
  jumlah: z.number().finite().nonnegative("Jumlah tunjangan tidak boleh negatif"),
});

export const tunjanganGenerateItemSchema = tunjanganItemSchema.extend({
  objek_pph21: z.boolean().optional().default(true),
});

export const potonganItemSchema = z.object({
  jenis: z.string().trim().min(1, "Jenis potongan wajib diisi"),
  keterangan: z.string().nullable().optional(),
  jumlah: z.number().finite().nonnegative("Jumlah potongan tidak boleh negatif"),
});

export const createPenggajianSchema = z.object({
  id_karyawan: z.number().int().positive(),
  id_evaluasi: z.number().int().positive().nullable().optional(),
  user_id: z.number().int().positive().nullable().optional(),
  bulan_periode: z.number().int().min(1).max(12),
  tahun_periode: z.number().int().min(2000).max(2100),
  gaji_pokok: z.number().finite().nonnegative().default(0),
  upah_lembur: z.number().finite().nonnegative().default(0),
  tunjangan: z.array(tunjanganItemSchema).optional().default([]),
  potongan: z.array(potonganItemSchema).optional().default([]),
  is_karyawan_berhenti: z.boolean().optional().default(false),
  iuran_pensiun_setahun: z.number().finite().nonnegative().optional().default(0),
});

export const generateDraftPenggajianSchema = z.object({
  id_karyawan: z.number().int().positive(),
  bulan_periode: z.number().int().min(1).max(12),
  tahun_periode: z.number().int().min(2000).max(2100),
  user_id: z.number().int().positive().nullable().optional(),
  tarif_lembur_per_jam: z.number().finite().nonnegative().optional(),
  potongan_bpjs: z.number().finite().nonnegative().optional().default(0),
  iuran_pensiun_setahun: z.number().finite().nonnegative().optional().default(0),
  tunjangan_tambahan: z.array(tunjanganGenerateItemSchema).optional().default([]),
  is_karyawan_berhenti: z.boolean().optional().default(false),
});

export const updatePenggajianSchema = z.object({
  id_evaluasi: z.number().int().positive().nullable().optional(),
  gaji_pokok: z.number().finite().nonnegative().optional(),
  upah_lembur: z.number().finite().nonnegative().optional(),
  is_karyawan_berhenti: z.boolean().optional(),
});

export const payPenggajianSchema = z.object({
  tgl_bayar: z.string().optional(),
  akun_beban_gaji_id: z.number().int().positive(),
  akun_kas_bank_id: z.number().int().positive(),
});