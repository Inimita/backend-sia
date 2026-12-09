/**
 * Skema Validasi Zod v4 (`^4.6.7`) — Modul Penerimaan Kas (Cicilan & Multi-Invoice)
 * Mematuhi aturan:
 * - Pesan error menggunakan `{ error: "..." }`
 * - Ekstraksi error menggunakan `z.flattenError(result.error).fieldErrors`
 */

import { z } from "zod";
import { createMinorUnitsSchema } from "../../core-bridge/money.bridge.js";
import {
  createBusinessDateSchema,
  isValidBusinessDate,
} from "../../lib/dates.js";

export const PAYMENT_METHOD_VALUES = Object.freeze([
  "BANK_TRANSFER",
  "VIRTUAL_ACCOUNT",
  "GIRO",
  "CHEQUE",
  "CASH",
]);

export const RECONCILIATION_STATUS_VALUES = Object.freeze([
  "UNRECONCILED",
  "RECONCILED",
]);

const POSITIVE_DIGITS_REGEX = /^\d+$/;
const MAX_POSTGRES_BIGINT = 9223372036854775807n;

const positiveIntField = (label) =>
  z
    .number({ error: `${label} wajib berupa bilangan bulat positif.` })
    .int({ error: `${label} harus berupa bilangan bulat.` })
    .min(1, { error: `${label} minimal bernilai 1.` })
    .max(Number.MAX_SAFE_INTEGER, {
      error: `${label} melebihi batas maksimum safe integer.`,
    });

const queryBigIntIdSchema = (label) =>
  z
    .string({ error: `${label} harus berupa string angka bulat positif.` })
    .trim()
    .refine(
      (val) => {
        if (!POSITIVE_DIGITS_REGEX.test(val)) return false;
        const big = BigInt(val);
        return big >= 1n && big <= MAX_POSTGRES_BIGINT;
      },
      { error: `${label} harus berupa ID bulat positif yang valid.` },
    )
    .transform((val) => BigInt(val).toString());

const queryPositivePageSchema = z.preprocess(
  (raw) => {
    if (raw === undefined || raw === null || raw === "") return undefined;
    if (typeof raw === "string" && POSITIVE_DIGITS_REGEX.test(raw.trim())) {
      return Number(raw.trim());
    }
    return raw;
  },
  z
    .number({ error: "page harus berupa bilangan bulat >= 1." })
    .int({ error: "page harus berupa bilangan bulat." })
    .min(1, { error: "page minimal bernilai 1." })
    .max(100000, { error: "page terlalu besar." })
    .optional(),
);

const queryLimitSchema = z.preprocess(
  (raw) => {
    if (raw === undefined || raw === null || raw === "") return 20;
    if (typeof raw === "string" && POSITIVE_DIGITS_REGEX.test(raw.trim())) {
      return Number(raw.trim());
    }
    return raw;
  },
  z
    .number({ error: "limit harus berupa angka bulat antara 1 sampai 100." })
    .int({ error: "limit harus berupa bilangan bulat." })
    .min(1, { error: "limit minimal 1." })
    .max(100, { error: "limit maksimal 100." }),
);

const queryReconciliationStatusSchema = z.preprocess(
  (raw) => (typeof raw === "string" ? raw.trim().toUpperCase() : raw),
  z.enum(RECONCILIATION_STATUS_VALUES, {
    error: "reconciliationStatus harus salah satu dari: UNRECONCILED, RECONCILED.",
  }),
);

export const listCashReceiptsQuerySchema = z
  .object({
    customerId: queryBigIntIdSchema("customerId").optional(),
    invoiceId: queryBigIntIdSchema("invoiceId").optional(),
    reconciliationStatus: queryReconciliationStatusSchema.optional(),
    fromDate: createBusinessDateSchema("fromDate").optional(),
    toDate: createBusinessDateSchema("toDate").optional(),
    page: queryPositivePageSchema,
    limit: queryLimitSchema,
    cursor: z
      .string({ error: "cursor harus berupa string." })
      .trim()
      .optional(),
  })
  .superRefine((query, ctx) => {
    if (query.fromDate && query.toDate && query.fromDate > query.toDate) {
      ctx.addIssue({
        code: "custom",
        path: ["fromDate"],
        message: "fromDate tidak boleh melebihi toDate.",
      });
    }
  });

const receivedAtInputSchema = z
  .string({
    error: "receivedAt harus berupa tanggal YYYY-MM-DD atau ISO-8601 timestamp.",
  })
  .trim()
  .refine(
    (val) => isValidBusinessDate(val) || !Number.isNaN(Date.parse(val)),
    {
      error:
        "receivedAt harus berformat YYYY-MM-DD atau ISO-8601 timestamp yang valid.",
    },
  );

const receiptAllocationItemSchema = z.strictObject(
  {
    invoiceId: positiveIntField("invoiceId"),
    // Izinkan >= 0 pada lapisan schema agar nilai 0 / ketidakcocokan total ditangani oleh 400 INVALID_ALLOCATION_SUM
    amount: createMinorUnitsSchema({ min: 0, label: "amount" }),
  },
  { error: "Item alokasi penerimaan kas memuat field yang tidak dikenali." },
);

export const createCashReceiptBodySchema = z
  .strictObject(
    {
      customerId: positiveIntField("customerId"),
      receiptNumber: z
        .string({ error: "receiptNumber harus berupa teks." })
        .trim()
        .min(3, { error: "receiptNumber minimal 3 karakter." })
        .max(64, { error: "receiptNumber maksimal 64 karakter." })
        .optional(),
      receivedAt: receivedAtInputSchema.optional(),
      paymentMethod: z.enum(PAYMENT_METHOD_VALUES, {
        error:
          "paymentMethod harus salah satu dari: BANK_TRANSFER, VIRTUAL_ACCOUNT, GIRO, CHEQUE, CASH.",
      }),
      bankAccountRef: z
        .string({ error: "bankAccountRef harus berupa teks." })
        .trim()
        .min(2, { error: "bankAccountRef minimal 2 karakter." })
        .max(120, { error: "bankAccountRef maksimal 120 karakter." })
        .optional(),
      bankReferenceNumber: z
        .string({ error: "bankReferenceNumber harus berupa teks." })
        .trim()
        .min(3, { error: "bankReferenceNumber minimal 3 karakter." })
        .max(120, { error: "bankReferenceNumber maksimal 120 karakter." })
        .optional(),
      bankReference: z
        .string({ error: "bankReference harus berupa teks." })
        .trim()
        .min(3, { error: "bankReference minimal 3 karakter." })
        .max(120, { error: "bankReference maksimal 120 karakter." })
        .optional(),
      totalAmount: createMinorUnitsSchema({ min: 0, label: "totalAmount" }),
      allocations: z
        .array(receiptAllocationItemSchema, {
          error: "allocations wajib berupa array alokasi pembayaran faktur.",
        })
        .min(1, { error: "allocations wajib memuat minimal 1 faktur." })
        .max(100, { error: "allocations maksimal 100 faktur per transaksi." }),
      notes: z
        .string({ error: "notes harus berupa teks." })
        .trim()
        .max(1000, { error: "notes maksimal 1000 karakter." })
        .optional(),
    },
    { error: "Payload penerimaan kas memuat field yang tidak dikenali." },
  )
  .superRefine((payload, ctx) => {
    const seenInvoices = new Set();
    payload.allocations.forEach((item, idx) => {
      if (seenInvoices.has(item.invoiceId)) {
        ctx.addIssue({
          code: "custom",
          path: ["allocations", idx, "invoiceId"],
          message: `invoiceId #${item.invoiceId} terduplikasi dalam daftar allocations.`,
        });
      }
      seenInvoices.add(item.invoiceId);
    });
  });
