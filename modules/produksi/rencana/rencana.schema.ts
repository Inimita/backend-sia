
import { z } from "zod";

export const createRencanaSchema = z.object({
  id_bom: z.string().min(1, "BOM wajib dipilih"),
  periode: z.string().min(1, "Periode wajib diisi"),
  target_produksi: z.number().positive(
    "Target produksi harus lebih dari 0",
  ),
});