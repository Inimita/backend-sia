/**
 * Skema Validasi Zod v4 (`^4.6.7`) — Modul Billing / Invoicing & 3-Way Matching
 * Mematuhi aturan wajib:
 * - Pesan error menggunakan `{ error: "..." }`
 * - Ekstraksi error menggunakan `z.flattenError(result.error).fieldErrors`
 * - Seluruh nominal & tarif pajak diproses tanpa aritmetika floating-point
 */

import { z } from "zod";
import { createMinorUnitsSchema } from "../../core-bridge/money.bridge.js";
import { isValidBusinessDate } from "../../lib/dates.js";

export const INVOICE_DB_STATUS_VALUES = Object.freeze([
  "DRAFT",
  "ISSUED",
  "PARTIALLY_PAID",
  "PAID",
  "OVERDUE",
  "WRITTEN_OFF",
  "CANCELLED",
]);

/** Default tarif PPN Indonesia 11.00% = 1100 basis points */
export const DEFAULT_PPN_BPS = 1100;

const POSITIVE_DIGITS_REGEX = /^\d+$/;
const RATE_PERCENT_REGEX = /^(\d{1,3})(?:\.(\d{1,2}))?$/;
const MAX_POSTGRES_BIGINT = 9223372036854775807n;

export function getConfiguredDefaultTaxRateBps() {
  const raw = process.env.REVENUE_DEFAULT_PPN_BPS;
  if (typeof raw === "string" && POSITIVE_DIGITS_REGEX.test(raw.trim())) {
    const val = Number(raw.trim());
    if (val >= 0 && val <= 10000) return val;
  }
  return DEFAULT_PPN_BPS;
}

/**
 * Mengonversi basis points integer (`0..10000`) ke string persentase 2 desimal (`"11.00"`).
 * @param {number} bps
 * @returns {string}
 */
export function formatTaxBpsAsPercent(bps) {
  const safeBps = Math.max(0, Math.trunc(Number(bps ?? 0)));
  const padded = String(safeBps).padStart(3, "0");
  return `${padded.slice(0, -2)}.${padded.slice(-2)}`;
}

/**
 * Mengonversi input `taxRate` persen (`11` atau `"11.00"`) ke integer basis points (`0..10000`).
 * @param {string | number} rawPercent
 * @returns {number | null}
 */
export function parseTaxRatePercentToBps(rawPercent) {
  if (typeof rawPercent === "number" && !Number.isFinite(rawPercent)) {
    return null;
  }
  const match = RATE_PERCENT_REGEX.exec(String(rawPercent).trim());
  if (!match) return null;
  const bps = Number(`${match[1]}${(match[2] ?? "").padEnd(2, "0")}`);
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10000) return null;
  return bps;
}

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

const queryInvoiceStatusSchema = z.preprocess(
  (raw) => {
    if (typeof raw !== "string") return raw;
    const upper = raw.trim().toUpperCase();
    return upper === "UNPAID" ? "ISSUED" : upper;
  },
  z.enum(INVOICE_DB_STATUS_VALUES, {
    error:
      "status harus salah satu dari: UNPAID, ISSUED, PARTIALLY_PAID, PAID, OVERDUE, WRITTEN_OFF, CANCELLED.",
  }),
);

const queryBooleanSchema = z.preprocess((raw) => {
  if (raw === undefined || raw === null || raw === "") return false;
  if (typeof raw === "boolean") return raw;
  const norm = String(raw).trim().toLowerCase();
  if (norm === "true" || norm === "1") return true;
  if (norm === "false" || norm === "0") return false;
  return raw;
}, z.boolean({ error: "overdueOnly harus bernilai true atau false." }));

export const listInvoicesQuerySchema = z.object({
  customerId: queryBigIntIdSchema("customerId").optional(),
  salesOrderId: queryBigIntIdSchema("salesOrderId").optional(),
  status: queryInvoiceStatusSchema.optional(),
  overdueOnly: queryBooleanSchema,
  page: queryPositivePageSchema,
  limit: queryLimitSchema,
  cursor: z
    .string({ error: "cursor harus berupa string." })
    .trim()
    .optional(),
});

const issuedAtInputSchema = z
  .string({ error: "issuedAt harus berupa tanggal YYYY-MM-DD atau ISO-8601 timestamp." })
  .trim()
  .refine(
    (val) => isValidBusinessDate(val) || !Number.isNaN(Date.parse(val)),
    {
      error: "issuedAt harus berformat YYYY-MM-DD atau ISO-8601 timestamp yang valid.",
    },
  );

const taxRateBpsInputSchema = z
  .number({ error: "taxRateBps harus berupa bilangan bulat basis points (0..10000)." })
  .int({ error: "taxRateBps harus berupa bilangan bulat." })
  .min(0, { error: "taxRateBps minimal 0." })
  .max(10000, { error: "taxRateBps maksimal 10000 (100.00%)." });

const taxRatePercentInputSchema = z
  .union([
    z.string({ error: "taxRate harus berupa angka atau string persen (0..100)." }),
    z.number({ error: "taxRate harus berupa angka atau string persen (0..100)." }),
  ])
  .refine((val) => parseTaxRatePercentToBps(val) !== null, {
    error:
      "taxRate harus berada di rentang 0 sampai 100 dengan maksimal 2 angka desimal.",
  });

const draftVerificationItemSchema = z.strictObject(
  {
    salesOrderItemId: positiveIntField("salesOrderItemId").optional(),
    productId: positiveIntField("productId"),
    quantity: z
      .number({ error: "quantity wajib berupa bilangan bulat positif." })
      .int({ error: "quantity harus berupa bilangan bulat." })
      .min(1, { error: "quantity minimal 1." })
      .max(1000000000, { error: "quantity melebihi batas wajar." }),
    unitPrice: createMinorUnitsSchema({ min: 0, label: "unitPrice" }).optional(),
    lineTotal: createMinorUnitsSchema({ min: 0, label: "lineTotal" }).optional(),
  },
  { error: "Item verifikasi faktur memuat field yang tidak valid." },
);

const deliveryOrderIdsArraySchema = z
  .array(positiveIntField("deliveryOrderId"), {
    error: "deliveryOrderIds wajib berupa array ID Delivery Order.",
  })
  .min(1, { error: "deliveryOrderIds wajib memuat minimal 1 ID Delivery Order." })
  .max(100, { error: "deliveryOrderIds maksimal 100 Delivery Order dalam satu faktur." });

function validateCommonThreeWayFields(payload, ctx) {
  const resolvedSoId = payload.salesOrderId ?? payload.soId;
  if (!resolvedSoId) {
    ctx.addIssue({
      code: "custom",
      path: ["salesOrderId"],
      message: "salesOrderId wajib diisi.",
    });
  }

  if (
    payload.salesOrderId !== undefined &&
    payload.soId !== undefined &&
    payload.salesOrderId !== payload.soId
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["salesOrderId"],
      message: "salesOrderId dan soId tidak cocok.",
    });
  }

  const seenDoIds = new Set();
  payload.deliveryOrderIds.forEach((doId, index) => {
    if (seenDoIds.has(doId)) {
      ctx.addIssue({
        code: "custom",
        path: ["deliveryOrderIds", index],
        message: `Delivery Order ID ${doId} duplikat di dalam deliveryOrderIds.`,
      });
    }
    seenDoIds.add(doId);
  });

  if (payload.taxRateBps !== undefined && payload.taxRate !== undefined) {
    const converted = parseTaxRatePercentToBps(payload.taxRate);
    if (converted !== payload.taxRateBps) {
      ctx.addIssue({
        code: "custom",
        path: ["taxRateBps"],
        message: "taxRateBps tidak konsisten dengan nilai taxRate.",
      });
    }
  }
}

export const threeWayMatchBodySchema = z
  .strictObject(
    {
      salesOrderId: positiveIntField("salesOrderId").optional(),
      soId: positiveIntField("soId").optional(),
      deliveryOrderIds: deliveryOrderIdsArraySchema,
      issuedAt: issuedAtInputSchema.optional(),
      taxRateBps: taxRateBpsInputSchema.optional(),
      taxRate: taxRatePercentInputSchema.optional(),
      items: z
        .array(draftVerificationItemSchema, {
          error: "items harus berupa array item verifikasi.",
        })
        .min(1, { error: "items minimal memuat 1 baris apabila disertakan." })
        .max(200, { error: "items maksimal 200 baris." })
        .optional(),
    },
    {
      error:
        "Payload preview 3-way match tidak valid atau memuat field yang tidak diizinkan.",
    },
  )
  .superRefine(validateCommonThreeWayFields);

export const createInvoiceBodySchema = z
  .strictObject(
    {
      salesOrderId: positiveIntField("salesOrderId").optional(),
      soId: positiveIntField("soId").optional(),
      deliveryOrderIds: deliveryOrderIdsArraySchema,
      invoiceNumber: z
        .string({ error: "invoiceNumber harus berupa string." })
        .trim()
        .min(3, { error: "invoiceNumber minimal 3 karakter." })
        .max(60, { error: "invoiceNumber maksimal 60 karakter." })
        .regex(/^[A-Za-z0-9._/-]+$/, {
          error:
            "invoiceNumber hanya boleh memuat huruf, angka, titik, garis miring, garis bawah, atau tanda hubung.",
        })
        .optional(),
      efakturNumber: z
        .union([
          z
            .string({ error: "efakturNumber harus berupa string atau null." })
            .trim()
            .min(3, { error: "efakturNumber minimal 3 karakter." })
            .max(60, { error: "efakturNumber maksimal 60 karakter." }),
          z.null(),
        ])
        .transform((val) => (val === null || val === "" ? null : val))
        .optional(),
      issuedAt: issuedAtInputSchema.optional(),
      taxRateBps: taxRateBpsInputSchema.optional(),
      taxRate: taxRatePercentInputSchema.optional(),
      items: z
        .array(draftVerificationItemSchema, {
          error: "items harus berupa array item verifikasi.",
        })
        .min(1, { error: "items minimal memuat 1 baris apabila disertakan." })
        .max(200, { error: "items maksimal 200 baris." })
        .optional(),
      notes: z
        .union([
          z
            .string({ error: "notes harus berupa string atau null." })
            .trim()
            .max(500, { error: "notes maksimal 500 karakter." }),
          z.null(),
        ])
        .transform((val) => (val === null || val === "" ? null : val))
        .optional(),
    },
    {
      error:
        "Payload penerbitan Invoice tidak valid atau memuat field yang tidak diizinkan.",
    },
  )
  .superRefine(validateCommonThreeWayFields);
