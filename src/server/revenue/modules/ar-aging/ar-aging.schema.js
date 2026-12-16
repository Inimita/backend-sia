/**
 * Skema Validasi Zod v4 (`^4.6.7`) — Modul Umur Piutang (AR Aging) & Persetujuan Tinjauan
 * Mematuhi aturan:
 * - Pesan error menggunakan `{ error: "..." }`
 * - Ekstraksi error menggunakan `z.flattenError(result.error).fieldErrors`
 */

import { z } from "zod";
import { createBusinessDateSchema } from "../../lib/dates.js";

export const AR_AGING_REVIEW_DECISIONS = Object.freeze([
  "APPROVED",
  "REJECTED",
]);

export const AR_AGING_REVIEW_STATUS_VALUES = Object.freeze([
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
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

export const getArAgingQuerySchema = z.object({
  asOfDate: createBusinessDateSchema("asOfDate").optional(),
  customerId: queryBigIntIdSchema("customerId").optional(),
});

export const listArAgingReviewsQuerySchema = z.object({
  status: z
    .preprocess(
      (raw) => (typeof raw === "string" ? raw.trim().toUpperCase() : raw),
      z.enum(AR_AGING_REVIEW_STATUS_VALUES, {
        error:
          "status harus salah satu dari: PENDING_APPROVAL, APPROVED, REJECTED.",
      }),
    )
    .optional(),
  page: queryPositivePageSchema,
  limit: queryLimitSchema,
  cursor: z
    .string({ error: "cursor harus berupa string." })
    .trim()
    .optional(),
});

export const createArAgingReviewBodySchema = z.strictObject(
  {
    asOfDate: createBusinessDateSchema("asOfDate").optional(),
    customerId: positiveIntField("customerId").optional(),
    notes: z
      .string({ error: "notes harus berupa teks." })
      .trim()
      .max(1000, { error: "notes maksimal 1000 karakter." })
      .optional(),
  },
  { error: "Payload pengajuan tinjauan umur piutang memuat field yang tidak dikenali." },
);

export const approveArAgingReviewBodySchema = z
  .strictObject(
    {
      decision: z.enum(AR_AGING_REVIEW_DECISIONS, {
        error: "decision wajib bernilai APPROVED atau REJECTED.",
      }),
      approvalNotes: z
        .string({ error: "approvalNotes harus berupa teks." })
        .trim()
        .max(1000, { error: "approvalNotes maksimal 1000 karakter." })
        .optional(),
      expectedVersion: positiveIntField("expectedVersion").optional(),
    },
    { error: "Payload persetujuan tinjauan umur piutang memuat field yang tidak dikenali." },
  )
  .superRefine((payload, ctx) => {
    if (
      payload.decision === "REJECTED" &&
      (!payload.approvalNotes || payload.approvalNotes.trim().length < 3)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["approvalNotes"],
        message:
          "approvalNotes wajib diisi (minimal 3 karakter) apabila decision adalah REJECTED.",
      });
    }
  });
