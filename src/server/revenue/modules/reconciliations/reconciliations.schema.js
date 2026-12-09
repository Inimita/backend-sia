/**
 * Skema Validasi Zod v4 (`^4.6.7`) — Modul Rekonsiliasi Bank (Sesi 5)
 * Mematuhi aturan:
 * - Pesan error menggunakan `{ error: "..." }`
 * - Ekstraksi error menggunakan `z.flattenError(result.error).fieldErrors`
 */

import { z } from "zod";
import { createMinorUnitsSchema } from "../../core-bridge/money.bridge.js";
import { createBusinessDateSchema } from "../../lib/dates.js";

const POSITIVE_DIGITS_REGEX = /^\d+$/;

const positiveIntField = (label) =>
  z
    .number({ error: `${label} wajib berupa bilangan bulat positif.` })
    .int({ error: `${label} harus berupa bilangan bulat.` })
    .min(1, { error: `${label} minimal bernilai 1.` })
    .max(Number.MAX_SAFE_INTEGER, {
      error: `${label} melebihi batas maksimum safe integer.`,
    });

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

export const listReconciliationsQuerySchema = z.object({
  bankAccountRef: z
    .string({ error: "bankAccountRef harus berupa teks." })
    .trim()
    .optional(),
  period: z
    .string({ error: "period harus berformat YYYY-MM." })
    .trim()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, {
      error: "period harus berformat YYYY-MM (mis. 2026-12).",
    })
    .optional(),
  page: queryPositivePageSchema,
  limit: queryLimitSchema,
  cursor: z
    .string({ error: "cursor harus berupa string." })
    .trim()
    .optional(),
});

const statementEntryInputSchema = z.strictObject(
  {
    statementRef: z
      .string({ error: "statementRef wajib berupa teks referensi mutasi bank." })
      .trim()
      .min(2, { error: "statementRef minimal 2 karakter." })
      .max(120, { error: "statementRef maksimal 120 karakter." }),
    transactionDate: createBusinessDateSchema("transactionDate"),
    amount: createMinorUnitsSchema({ min: 0, label: "amount" }),
    description: z
      .string({ error: "description harus berupa teks." })
      .trim()
      .max(500, { error: "description maksimal 500 karakter." })
      .optional(),
    matchedReceiptId: positiveIntField("matchedReceiptId"),
  },
  { error: "Baris statementEntries memuat field yang tidak dikenali." },
);

export const createReconciliationBodySchema = z
  .strictObject(
    {
      bankAccountRef: z
        .string({ error: "bankAccountRef wajib berupa teks kode/nomor rekening bank." })
        .trim()
        .min(2, { error: "bankAccountRef minimal 2 karakter." })
        .max(120, { error: "bankAccountRef maksimal 120 karakter." }),
      periodStart: createBusinessDateSchema("periodStart"),
      periodEnd: createBusinessDateSchema("periodEnd"),
      statementEntries: z
        .array(statementEntryInputSchema, {
          error: "statementEntries wajib berupa array mutasi rekening koran.",
        })
        .min(1, { error: "statementEntries wajib memuat minimal 1 baris mutasi." })
        .max(200, { error: "statementEntries maksimal 200 baris per sesi." }),
      notes: z
        .string({ error: "notes harus berupa teks." })
        .trim()
        .max(1000, { error: "notes maksimal 1000 karakter." })
        .optional(),
    },
    { error: "Payload rekonsiliasi bank memuat field yang tidak dikenali." },
  )
  .superRefine((payload, ctx) => {
    if (payload.periodStart > payload.periodEnd) {
      ctx.addIssue({
        code: "custom",
        path: ["periodStart"],
        message: "periodStart tidak boleh melebihi periodEnd.",
      });
    }

    const seenStatementRefs = new Set();
    const seenReceiptIds = new Set();

    payload.statementEntries.forEach((entry, index) => {
      const refKey = entry.statementRef.toLowerCase();
      if (seenStatementRefs.has(refKey)) {
        ctx.addIssue({
          code: "custom",
          path: ["statementEntries", index, "statementRef"],
          message: `statementRef "${entry.statementRef}" terduplikasi dalam satu sesi rekonsiliasi.`,
        });
      }
      seenStatementRefs.add(refKey);

      if (seenReceiptIds.has(entry.matchedReceiptId)) {
        ctx.addIssue({
          code: "custom",
          path: ["statementEntries", index, "matchedReceiptId"],
          message: `matchedReceiptId #${entry.matchedReceiptId} terduplikasi dalam satu sesi rekonsiliasi.`,
        });
      }
      seenReceiptIds.add(entry.matchedReceiptId);
    });
  });
