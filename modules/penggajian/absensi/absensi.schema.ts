import { z } from "zod";

export const createAbsensiSchema = z.object({
  id_karyawan: z.number().int().positive(),
  id_lembur: z.number().int().positive().nullable().optional(),
  id_cuti: z.number().int().positive().nullable().optional(),
  tanggal: z.string().min(1, "Tanggal wajib diisi"),
  shift_kerja: z.string().nullable().optional(),
  jam_masuk: z.string().nullable().optional(),
  jam_keluar: z.string().nullable().optional(),
  status_kehadiran: z.string().min(1, "Status kehadiran wajib diisi"),
  menit_terlambat: z.number().int().nonnegative().default(0),
});

export const verifyAbsensiSchema = z.object({
  status_verifikasi: z.enum(["Terverifikasi", "Ditolak"]),
  alasan: z.string().optional(),
});

export const createCutiSchema = z.object({
  id_karyawan: z.number().int().positive(),
  tgl_mulai: z.string().min(1),
  tgl_selesai: z.string().min(1),
  jenis_cuti_izin: z.string().min(1),
  jumlah_hari: z.number().positive("Jumlah hari harus lebih dari 0"),
});

export const approvalActionSchema = z.object({
  status_persetujuan: z.enum(["Disetujui", "Ditolak"]),
  alasan: z.string().optional(),
});

export const createLemburSchema = z.object({
  id_karyawan: z.number().int().positive(),
  no_spkl: z.string().min(1, "Nomor SPKL wajib diisi"),
  tanggal: z.string().min(1),
  jenis_hari: z.string().nullable().optional(),
  jam_mulai: z.string().nullable().optional(),
  jam_selesai: z.string().nullable().optional(),
  durasi_jam: z.number().nonnegative().default(0),
});
// Rekap absensi & lembur bulanan yang diinput staf SDM dari aplikasi
// (contoh: 176 jam kerja, 14 jam lembur dalam satu periode).
export const rekapAbsensiSchema = z.object({
  id_karyawan: z.number().int().positive(),
  bulan: z.number().int().min(1).max(12),
  tahun: z.number().int().min(2000).max(2100),
  jam_kerja: z.number().positive("Jam kerja harus lebih dari 0").max(300),
  jam_lembur: z.number().nonnegative().max(120).default(0),
  jam_per_hari: z.number().positive().max(12).default(8),
  shift_kerja: z.string().min(1).default("Pagi"),
  jenis_hari_lembur: z.string().min(1).default("Hari Kerja"),
});

export const verifyRekapSchema = z.object({
  id_karyawan: z.number().int().positive(),
  bulan: z.number().int().min(1).max(12),
  tahun: z.number().int().min(2000).max(2100),
  status_verifikasi: z.enum(["Terverifikasi", "Ditolak"]),
});

// Pengisian otomatis rekap absensi & lembur seluruh karyawan aktif.
export const autoRekapSchema = z.object({
  bulan: z.number().int().min(1).max(12),
  tahun: z.number().int().min(2000).max(2100),
  jam_per_hari: z.number().positive().max(12).default(8),
  shift_kerja: z.string().min(1).default("Pagi"),
});
