
import { z } from "zod";

export const productionUnitSchema = z.enum([
  "pcs",
  "karton",
  "batang",
  "kg",
  "liter",
]);

const periodeSchema = z
  .string()
  .trim()
  .regex(
    /^(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember) \d{4} - Week [1-4]$/,
    "Periode harus menggunakan format Bulan Tahun - Week 1 sampai Week 4",
  );

export const createRencanaSchema = z.object({
  id_bom: z.string().min(1, "BOM wajib dipilih"),
  periode: periodeSchema,
  target_produksi: z.number().positive(
    "Target produksi harus lebih dari 0",
  ),
  satuan: productionUnitSchema,
});

export const validateRencanaStockSchema = z.object({
  id_bom: z.string().min(1, "BOM wajib dipilih"),
  target_produksi: z.number().positive(
    "Target produksi harus lebih dari 0",
  ),
  satuan: productionUnitSchema,
});

export const rencanaStockShortageSchema = z.object({
  bahan_id: z.string(),
  nama_bahan: z.string(),
  satuan: z.string(),
  jumlah_dibutuhkan: z.number().nonnegative(),
  stok_tersedia: z.number().nonnegative(),
  kekurangan: z.number().positive(),
});

export const createRencanaRpcResultSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    rencana: z.record(z.string(), z.unknown()),
  }),
  z.object({
    ok: z.literal(false),
    shortages: z.array(rencanaStockShortageSchema),
  }),
]);