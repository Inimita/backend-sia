/**
 * Skema Validasi Zod v4 (`^4.6.7`) — Modul Sales Orders (`pendapatan`)
 * Mematuhi aturan wajib:
 * - Pesan kustom menggunakan `{ error: "..." }`
 * - Nominal uang dalam IDR minor units integer (`100 = Rp1`)
 * - Tidak menerima subtotal/discountAmount/totalAmount dari client
 */

import { z } from "zod";
import { createMinorUnitsSchema } from "../../core-bridge/money.bridge.js";
import { createBusinessDateSchema } from "../../lib/dates.js";

export const ORDER_CHANNEL_VALUES = Object.freeze([
  "DIRECT",
  "PORTAL",
  "EMAIL",
  "PHONE",
  "EDI",
  "MARKETPLACE",
]);

export const ORDER_STATUS_VALUES = Object.freeze([
  "DRAFT",
  "PENDING_APPROVAL",
  "CONFIRMED",
  "PROCESSING",
  "PARTIALLY_DELIVERED",
  "DELIVERED",
  "COMPLETED",
  "CANCELLED",
]);

export const CREDIT_STATUS_VALUES = Object.freeze([
  "NOT_REQUIRED",
  "PENDING",
  "APPROVED",
  "REJECTED",
  "ON_HOLD",
]);

export const APPROVAL_DECISION_VALUES = Object.freeze([
  "APPROVED",
  "REJECTED",
]);

export const SO_PAYMENT_METHOD_VALUES = Object.freeze(["TUNAI", "KREDIT"]);

/** Batas standar diskon tanpa otorisasi khusus Manager: 5.00% = 500 basis points */
export const STANDARD_DISCOUNT_LIMIT_BPS = 500n;

const DISCOUNT_RATE_REGEX = /^(\d{1,3})(?:\.(\d{1,2}))?$/;
const POSITIVE_DIGITS_REGEX = /^\d+$/;
const MAX_POSTGRES_BIGINT = 9223372036854775807n;

/**
 * Mengonversi string tarif persen tervalidasi ("0.00".."100.00") ke basis points BigInt (0n..10000n).
 * @param {string} canonicalRate
 * @returns {bigint}
 */
export function discountRateToBps(canonicalRate) {
  const match = DISCOUNT_RATE_REGEX.exec(String(canonicalRate).trim());
  if (!match) return 0n;
  const whole = match[1];
  const frac = (match[2] ?? "").padEnd(2, "0");
  return BigInt(`${whole}${frac}`);
}

const discountRateSchema = z
  .union(
    [
      z.string({ error: "discountRate harus berupa angka atau string desimal (0..100)." }),
      z.number({ error: "discountRate harus berupa angka atau string desimal (0..100)." }),
    ],
    { error: "discountRate harus berupa angka atau string persen (0..100, maks 2 desimal)." },
  )
  .refine(
    (raw) => {
      if (typeof raw === "number" && !Number.isFinite(raw)) return false;
      const str = String(raw).trim();
      const match = DISCOUNT_RATE_REGEX.exec(str);
      if (!match) return false;
      const bps = BigInt(`${match[1]}${(match[2] ?? "").padEnd(2, "0")}`);
      return bps >= 0n && bps <= 10000n;
    },
    {
      error:
        "discountRate harus berada di rentang 0 sampai 100 dengan maksimal 2 angka desimal.",
    },
  )
  .transform((raw) => {
    const match = /** @type {RegExpExecArray} */ (
      DISCOUNT_RATE_REGEX.exec(String(raw).trim())
    );
    const whole = String(Number(match[1]));
    const frac = (match[2] ?? "").padEnd(2, "0");
    return `${whole}.${frac}`;
  });

const expectedVersionSchema = z
  .number({
    error: "expectedVersion wajib disertakan berupa bilangan bulat >= 1.",
  })
  .int({ error: "expectedVersion harus berupa bilangan bulat." })
  .min(1, { error: "expectedVersion minimal bernilai 1." });

const positiveEntityIdSchema = (label) =>
  z
    .number({ error: `${label} wajib berupa bilangan bulat positif.` })
    .int({ error: `${label} harus berupa bilangan bulat.` })
    .min(1, { error: `${label} minimal bernilai 1.` })
    .max(Number.MAX_SAFE_INTEGER, {
      error: `${label} melebihi batas maksimum safe integer.`,
    });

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

export const listSalesOrdersQuerySchema = z
  .object({
    search: z
      .string({ error: "search harus berupa string." })
      .trim()
      .max(100, { error: "search maksimal 100 karakter." })
      .optional(),
    status: z
      .enum(ORDER_STATUS_VALUES, {
        error: `status harus salah satu dari: ${ORDER_STATUS_VALUES.join(", ")}.`,
      })
      .optional(),
    creditStatus: z
      .enum(CREDIT_STATUS_VALUES, {
        error: `creditStatus harus salah satu dari: ${CREDIT_STATUS_VALUES.join(", ")}.`,
      })
      .optional(),
    customerId: queryBigIntIdSchema("customerId").optional(),
    dateFrom: createBusinessDateSchema("dateFrom").optional(),
    dateTo: createBusinessDateSchema("dateTo").optional(),
    limit: queryLimitSchema,
    cursor: z
      .string({ error: "cursor harus berupa string." })
      .trim()
      .optional(),
  })
  .refine(
    (query) => !query.dateFrom || !query.dateTo || query.dateTo >= query.dateFrom,
    {
      error: "dateTo harus sama dengan atau setelah dateFrom.",
      path: ["dateTo"],
    },
  );

const salesOrderItemInputSchema = z.strictObject(
  {
    productId: positiveEntityIdSchema("productId"),
    quantity: z
      .number({ error: "quantity wajib berupa bilangan bulat positif." })
      .int({ error: "quantity harus berupa bilangan bulat." })
      .min(1, { error: "quantity minimal 1." })
      .max(1000000000, { error: "quantity melebihi batas wajar transaksi." }),
    unitPrice: createMinorUnitsSchema({ min: 0, label: "unitPrice" }).optional(),
  },
  { error: "Item Sales Order tidak valid atau memuat field yang tidak diizinkan." },
);

export const createSalesOrderBodySchema = z
  .strictObject(
    {
      soNumber: z
        .string({ error: "soNumber harus berupa string." })
        .trim()
        .min(3, { error: "soNumber minimal 3 karakter." })
        .max(60, { error: "soNumber maksimal 60 karakter." })
        .regex(/^[A-Za-z0-9._/-]+$/, {
          error:
            "soNumber hanya boleh memuat huruf, angka, titik, garis miring, garis bawah, atau tanda hubung.",
        })
        .optional(),
      customerId: positiveEntityIdSchema("customerId"),
      soDate: createBusinessDateSchema("soDate").optional(),
      orderChannel: z.enum(ORDER_CHANNEL_VALUES, {
        error: `orderChannel harus salah satu dari: ${ORDER_CHANNEL_VALUES.join(", ")}.`,
      }),
      warehouseId: z
        .union([
          positiveEntityIdSchema("warehouseId"),
          z
            .string({ error: "warehouseId harus berupa angka atau kode gudang." })
            .trim()
            .min(1, { error: "warehouseId tidak boleh kosong." })
            .max(50, { error: "warehouseId maksimal 50 karakter." }),
          z.null(),
        ])
        .transform((val) => (val === null || val === "" ? null : String(val)))
        .optional(),
      warehouseName: z
        .union([
          z
            .string({ error: "warehouseName harus berupa string atau null." })
            .trim()
            .max(120, { error: "warehouseName maksimal 120 karakter." }),
          z.null(),
        ])
        .transform((val) => (val === null || val === "" ? null : val))
        .optional(),
      paymentMethod: z
        .enum(SO_PAYMENT_METHOD_VALUES, {
          error: "paymentMethod harus bernilai TUNAI atau KREDIT.",
        })
        .default("KREDIT"),
      customerPoNumber: z
        .union([
          z
            .string({ error: "customerPoNumber harus berupa string atau null." })
            .trim()
            .max(100, { error: "customerPoNumber maksimal 100 karakter." }),
          z.null(),
        ])
        .transform((val) => (val === null || val === "" ? null : val))
        .optional(),
      discountRate: discountRateSchema.default("0.00"),
      discountReason: z
        .union([
          z
            .string({ error: "discountReason harus berupa string atau null." })
            .trim()
            .max(500, { error: "discountReason maksimal 500 karakter." }),
          z.null(),
        ])
        .transform((val) => (val === null || val === "" ? null : val))
        .optional(),
      items: z
        .array(salesOrderItemInputSchema, {
          error: "items wajib berupa array item pesanan.",
        })
        .min(1, { error: "Sales Order wajib memuat minimal 1 item." })
        .max(200, { error: "Sales Order maksimal memuat 200 item." }),
    },
    {
      error:
        "Payload pembuatan Sales Order tidak valid atau memuat field yang tidak diizinkan (seperti subtotal/totalAmount manual).",
    },
  )
  .superRefine((payload, ctx) => {
    const seenProductIds = new Set();
    let hasPositiveLinePrice = false;

    payload.items.forEach((item, index) => {
      if (seenProductIds.has(item.productId)) {
        ctx.addIssue({
          code: "custom",
          path: ["items", index, "productId"],
          message: `productId ${item.productId} duplikat; gabungkan kuantitas ke dalam satu baris item.`,
        });
      }
      seenProductIds.add(item.productId);

      if (item.unitPrice === undefined || item.unitPrice > 0) {
        hasPositiveLinePrice = true;
      }
    });

    const discountBps = discountRateToBps(payload.discountRate);

    if (discountBps > 0n && !hasPositiveLinePrice) {
      ctx.addIssue({
        code: "custom",
        path: ["discountRate"],
        message: "discountRate tidak boleh lebih dari 0% apabila seluruh item bernilai 0.",
      });
    }

    if (discountBps > STANDARD_DISCOUNT_LIMIT_BPS) {
      const reason = payload.discountReason ?? "";
      if (reason.length < 5) {
        ctx.addIssue({
          code: "custom",
          path: ["discountReason"],
          message:
            "discountReason wajib diisi (minimal 5 karakter) karena discountRate melebihi 5%.",
        });
      }
    }
  });

const optionalApprovalNotesSchema = z
  .union([
    z
      .string({ error: "notes harus berupa string atau null." })
      .trim()
      .max(500, { error: "notes maksimal 500 karakter." }),
    z.null(),
  ])
  .transform((val) => (val === null || val === "" ? null : val))
  .optional();

export const discountApprovalBodySchema = z.strictObject(
  {
    expectedVersion: expectedVersionSchema,
    decision: z.enum(APPROVAL_DECISION_VALUES, {
      error: "decision harus bernilai APPROVED atau REJECTED.",
    }),
    notes: optionalApprovalNotesSchema,
  },
  { error: "Payload otorisasi diskon tidak valid atau memuat field asing." },
);

export const creditApprovalBodySchema = z.strictObject(
  {
    expectedVersion: expectedVersionSchema,
    decision: z.enum(APPROVAL_DECISION_VALUES, {
      error: "decision harus bernilai APPROVED atau REJECTED.",
    }),
    notes: optionalApprovalNotesSchema,
  },
  { error: "Payload persetujuan kredit tidak valid atau memuat field asing." },
);

export const confirmSalesOrderBodySchema = z.strictObject(
  {
    expectedVersion: expectedVersionSchema,
  },
  { error: "Payload konfirmasi Sales Order tidak valid atau memuat field asing." },
);

export const verifySalesOrderStockBodySchema = z.strictObject(
  {
    warehouseId: z
      .union([
        positiveEntityIdSchema("warehouseId"),
        z
          .string({ error: "warehouseId harus berupa angka atau kode gudang." })
          .trim()
          .min(1, { error: "warehouseId tidak boleh kosong." })
          .max(50, { error: "warehouseId maksimal 50 karakter." }),
      ])
      .optional(),
    notes: optionalApprovalNotesSchema,
  },
  { error: "Payload verifikasi stok tidak valid atau memuat field asing." },
);
