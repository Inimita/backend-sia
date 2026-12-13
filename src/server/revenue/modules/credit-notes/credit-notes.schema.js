import { z } from "zod";
import { isValidBusinessDate } from "../../lib/dates.js";

const positiveIntField = (label) =>
  z
    .number({ error: `${label} wajib berupa bilangan bulat positif.` })
    .int({ error: `${label} harus berupa bilangan bulat.` })
    .min(1, { error: `${label} minimal bernilai 1.` });

export const ITEM_CLASSIFICATION_VALUES = Object.freeze([
  "GOOD_RESELLABLE",
  "DAMAGED",
  "EXPIRED",
  "SCRAP",
]);

export const returnItemSchema = z.object({
  productId: positiveIntField("productId"),
  quantity: positiveIntField("quantity"),
  batchNo: z.string().trim().max(100).nullable().optional(),
  itemClassification: z
    .enum(ITEM_CLASSIFICATION_VALUES)
    .optional()
    .default("DAMAGED"),
});

export const createSalesReturnBodySchema = z.object({
  invoiceId: positiveIntField("invoiceId"),
  returnDate: z
    .string()
    .trim()
    .refine((v) => isValidBusinessDate(v), {
      error: "returnDate wajib berformat YYYY-MM-DD.",
    })
    .optional(),
  returnReason: z
    .string({ error: "returnReason wajib diisi." })
    .trim()
    .min(3, { error: "returnReason minimal 3 karakter." })
    .max(500),
  items: z
    .array(returnItemSchema)
    .min(1, { error: "Minimal 1 item retur wajib disertakan." }),
});

export const issueCreditNoteBodySchema = z.object({
  returnId: positiveIntField("returnId"),
  cnDate: z
    .string()
    .trim()
    .refine((v) => isValidBusinessDate(v), {
      error: "cnDate wajib berformat YYYY-MM-DD.",
    })
    .optional(),
  cnNumber: z.string().trim().max(100).optional(),
  alasan: z.string().trim().max(500).optional(),
});
