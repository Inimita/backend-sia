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

export const kondisiKewajibanSubjektifSchema = z.enum([
  "SUBJEK_PAJAK_PENUH",
  "MULAI_SETELAH_JANUARI",
  "BERAKHIR_SEBELUM_DESEMBER",
]);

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
  kondisi_kewajiban_subjektif: kondisiKewajibanSubjektifSchema
    .optional()
    .default("SUBJEK_PAJAK_PENUH"),
  iuran_pensiun_setahun: z.number().finite().nonnegative().optional().default(0),
});

export const generateDraftPenggajianSchema = z.object({
  id_karyawan: z.number().int().positive(),
  bulan_periode: z.number().int().min(1).max(12),
  tahun_periode: z.number().int().min(2000).max(2100),
  user_id: z.number().int().positive().nullable().optional(),
  tarif_lembur_per_jam: z.number().finite().nonnegative().optional(),
  hitung_bpjs_otomatis: z.boolean().optional(),
  ikut_bpjs_kesehatan: z.boolean().optional().default(true),
  ikut_bpjs_ketenagakerjaan: z.boolean().optional().default(true),
  kelompok_risiko_jkk: z.enum(["I", "II", "III", "IV", "V"]).optional().default("I"),
  iuran_pensiun_setahun: z.number().finite().nonnegative().optional().default(0),
  tunjangan_tambahan: z.array(tunjanganGenerateItemSchema).optional().default([]),
  is_karyawan_berhenti: z.boolean().optional().default(false),
  kondisi_kewajiban_subjektif: kondisiKewajibanSubjektifSchema
    .optional()
    .default("SUBJEK_PAJAK_PENUH"),
});

export const updatePenggajianSchema = z.object({
  id_evaluasi: z.number().int().positive().nullable().optional(),
  gaji_pokok: z.number().finite().nonnegative().optional(),
  upah_lembur: z.number().finite().nonnegative().optional(),
  is_karyawan_berhenti: z.boolean().optional(),
});

export const payPenggajianSchema = z.object({
  tgl_bayar: z.string().optional(),
  // Pencairan: Debit Utang Gaji (2102) / Kredit Kas/Bank (1101).
  // Bila akun tidak dikirim, database memakai akun berdasarkan kodenya.
  akun_utang_gaji_id: z.number().int().positive().optional(),
  akun_kas_bank_id: z.number().int().positive().optional(),
});

// Persetujuan manajer + jurnal akrual: Debit Beban Gaji (5103) / Kredit Utang Gaji (2102),
// Utang PPh 21 (2103), Utang Iuran BPJS (2104).
export const approvePenggajianSchema = z.object({
  tgl_jurnal: z.string().optional(),
  akun_beban_gaji_id: z.number().int().positive().optional(),
  akun_utang_gaji_id: z.number().int().positive().optional(),
  akun_utang_pph21_id: z.number().int().positive().optional(),
  akun_utang_potongan_id: z.number().int().positive().optional(),
});