import { z } from "zod";
import { isValidISODate } from "./pph21.utils";

export const statusPembayaranPPh21Schema = z.enum([
  "BELUM_DIBAYAR",
  "SUDAH_DIBAYAR",
]);

export const createPembayaranPPh21Schema = z
  .object({
    bulan_periode: z.number().int().min(1).max(12),
    tahun_periode: z.number().int().min(2000).max(2100),
    nominal_pembayaran: z
      .number()
      .finite()
      .nonnegative("Nominal pembayaran tidak boleh negatif"),
    tanggal_pembayaran: z.string().trim().nullable().optional(),
    nomor_referensi: z.string().trim().max(100).nullable().optional(),
    status: statusPembayaranPPh21Schema.optional(),
    catatan: z.string().trim().max(500).nullable().optional(),
  })
  .superRefine((val, ctx) => {
    const effectiveStatus =
      val.status ?? (val.nominal_pembayaran > 0 ? "SUDAH_DIBAYAR" : "BELUM_DIBAYAR");

    if (effectiveStatus === "SUDAH_DIBAYAR") {
      if (val.nominal_pembayaran <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["nominal_pembayaran"],
          message: "Nominal pembayaran harus lebih dari 0 untuk status SUDAH_DIBAYAR.",
        });
      }
      if (!val.tanggal_pembayaran || !isValidISODate(val.tanggal_pembayaran)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["tanggal_pembayaran"],
          message: "Tanggal pembayaran wajib berformat YYYY-MM-DD untuk status SUDAH_DIBAYAR.",
        });
      }
    } else if (
      val.tanggal_pembayaran &&
      !isValidISODate(val.tanggal_pembayaran)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tanggal_pembayaran"],
        message: "Format tanggal pembayaran harus YYYY-MM-DD.",
      });
    }
  });

export const updatePembayaranPPh21Schema = z.object({
  nominal_pembayaran: z
    .number()
    .finite()
    .positive("Nominal pembayaran harus lebih dari 0"),
  tanggal_pembayaran: z
    .string()
    .trim()
    .refine((v) => isValidISODate(v), "Format tanggal pembayaran harus YYYY-MM-DD"),
  nomor_referensi: z.string().trim().max(100).nullable().optional(),
  catatan: z.string().trim().max(500).nullable().optional(),
});

export const laporanPPh21QuerySchema = z.object({
  tahun_periode: z.number().int().min(2000).max(2100).optional(),
  bulan_periode: z.number().int().min(1).max(12).optional(),
});
