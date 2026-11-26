/**
 * Skema Validasi Zod v4 (`^4.6.7`) — Modul Customers
 * Mematuhi aturan wajib:
 * - Pesan kustom menggunakan `{ error: "..." }`
 * - Nominal uang dalam IDR minor units integer (`100 = Rp1`)
 */

import { z } from "zod";
import { createMinorUnitsSchema } from "../../core-bridge/money.bridge.js";

export const CUSTOMER_TYPE_VALUES = Object.freeze([
  "B2B",
  "B2C",
  "DISTRIBUTOR",
  "RETAIL",
  "CORPORATE",
]);

export const CUSTOMER_STATUS_VALUES = Object.freeze([
  "ACTIVE",
  "INACTIVE",
  "SUSPENDED",
]);

const customerCodeSchema = z
  .string({ error: "customerCode wajib diisi berupa string." })
  .trim()
  .min(2, { error: "customerCode minimal 2 karakter." })
  .max(50, { error: "customerCode maksimal 50 karakter." })
  .regex(/^[A-Za-z0-9._-]+$/, {
    error:
      "customerCode hanya boleh memuat huruf, angka, titik, garis bawah, atau tanda hubung.",
  });

const customerNameSchema = z
  .string({ error: "customerName wajib diisi berupa string." })
  .trim()
  .min(2, { error: "customerName minimal 2 karakter." })
  .max(200, { error: "customerName maksimal 200 karakter." });

const addressSchema = (label) =>
  z
    .string({ error: `${label} wajib diisi berupa string.` })
    .trim()
    .min(5, { error: `${label} minimal 5 karakter.` })
    .max(500, { error: `${label} maksimal 500 karakter.` });

const taxIdSchema = z
  .union(
    [
      z
        .string({ error: "taxId harus berupa string atau null." })
        .trim()
        .max(50, { error: "taxId maksimal 50 karakter." }),
      z.null(),
    ],
    { error: "taxId harus berupa string atau null." },
  )
  .transform((val) => {
    if (val === null || val === "") return null;
    return val;
  })
  .refine((val) => val === null || val.length >= 5, {
    error: "taxId minimal 5 karakter jika diisi.",
  });

const customerTypeSchema = z.enum(CUSTOMER_TYPE_VALUES, {
  error: `customerType harus salah satu dari: ${CUSTOMER_TYPE_VALUES.join(", ")}.`,
});

const customerStatusSchema = z.enum(CUSTOMER_STATUS_VALUES, {
  error: `customerStatus harus salah satu dari: ${CUSTOMER_STATUS_VALUES.join(", ")}.`,
});

const regionSchema = z
  .string({ error: "region wajib diisi berupa string." })
  .trim()
  .min(2, { error: "region minimal 2 karakter." })
  .max(100, { error: "region maksimal 100 karakter." });

const paymentTermDaysSchema = z
  .number({ error: "paymentTermDays harus berupa bilangan bulat." })
  .int({ error: "paymentTermDays harus berupa bilangan bulat." })
  .min(0, { error: "paymentTermDays tidak boleh negatif." })
  .max(3650, { error: "paymentTermDays maksimal 3650 hari." });

const creditLimitMinorSchema = createMinorUnitsSchema({
  min: 0,
  label: "creditLimit",
});

const queryLimitSchema = z
  .preprocess((raw) => {
    if (raw === undefined || raw === null || raw === "") return 20;
    if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
      return Number(raw.trim());
    }
    return raw;
  }, z.number({ error: "limit harus berupa angka bulat antara 1 sampai 100." }).int({ error: "limit harus berupa bilangan bulat." }).min(1, { error: "limit minimal 1." }).max(100, { error: "limit maksimal 100." }));

export const listCustomersQuerySchema = z.object({
  search: z
    .string({ error: "search harus berupa string." })
    .trim()
    .max(100, { error: "search maksimal 100 karakter." })
    .optional(),
  status: customerStatusSchema.optional(),
  customerType: customerTypeSchema.optional(),
  region: z
    .string({ error: "region harus berupa string." })
    .trim()
    .max(100, { error: "region maksimal 100 karakter." })
    .optional(),
  limit: queryLimitSchema,
  cursor: z
    .string({ error: "cursor harus berupa string." })
    .trim()
    .optional(),
});

export const createCustomerBodySchema = z.strictObject(
  {
    customerCode: customerCodeSchema,
    customerName: customerNameSchema,
    billingAddress: addressSchema("billingAddress"),
    shippingAddress: addressSchema("shippingAddress"),
    taxId: taxIdSchema.optional(),
    customerType: customerTypeSchema,
    region: regionSchema,
    paymentTermDays: paymentTermDaysSchema.optional(),
    creditLimit: creditLimitMinorSchema.optional(),
    customerStatus: customerStatusSchema.optional(),
  },
  { error: "Payload registrasi customer tidak valid atau memuat field asing." },
);

export const CUSTOMER_PROFILE_UPDATE_KEYS = Object.freeze([
  "customerName",
  "billingAddress",
  "shippingAddress",
  "taxId",
  "customerType",
  "region",
]);

export const CUSTOMER_CREDIT_UPDATE_KEYS = Object.freeze([
  "creditLimit",
  "paymentTermDays",
  "customerStatus",
]);

const ALL_UPDATABLE_KEYS = [
  ...CUSTOMER_PROFILE_UPDATE_KEYS,
  ...CUSTOMER_CREDIT_UPDATE_KEYS,
];

export const updateCustomerBodySchema = z
  .strictObject(
    {
      expectedVersion: z
        .number({
          error: "expectedVersion wajib disertakan berupa bilangan bulat >= 1.",
        })
        .int({ error: "expectedVersion harus berupa bilangan bulat." })
        .min(1, { error: "expectedVersion minimal bernilai 1." }),
      customerName: customerNameSchema.optional(),
      billingAddress: addressSchema("billingAddress").optional(),
      shippingAddress: addressSchema("shippingAddress").optional(),
      taxId: taxIdSchema.optional(),
      customerType: customerTypeSchema.optional(),
      region: regionSchema.optional(),
      paymentTermDays: paymentTermDaysSchema.optional(),
      creditLimit: creditLimitMinorSchema.optional(),
      customerStatus: customerStatusSchema.optional(),
    },
    { error: "Payload update customer tidak valid atau memuat field yang tidak diizinkan." },
  )
  .refine(
    (payload) => ALL_UPDATABLE_KEYS.some((key) => payload[key] !== undefined),
    {
      error:
        "Minimal satu field perubahan selain expectedVersion wajib dikirimkan.",
    },
  );
