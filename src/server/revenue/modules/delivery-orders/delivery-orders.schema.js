/**
 * Skema Validasi Zod v4 (`^4.6.7`) — Modul Delivery Orders & Signed DO (UC4)
 * Mematuhi aturan wajib:
 * - Pesan kustom menggunakan `{ error: "..." }`
 * - Ekstraksi error menggunakan `z.flattenError(result.error).fieldErrors`
 */

import { z } from "zod";
import { createBusinessDateSchema } from "../../lib/dates.js";

export const DELIVERY_STATUS_VALUES = Object.freeze([
  "DRAFT",
  "SCHEDULED",
  "IN_TRANSIT",
  "DELIVERED",
  "SIGNED",
  "CANCELLED",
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

const queryDeliveryStatusSchema = z.preprocess(
  (raw) => {
    if (typeof raw === "string" && raw.trim().toUpperCase() === "DISPATCHED") {
      return "IN_TRANSIT";
    }
    return typeof raw === "string" ? raw.trim().toUpperCase() : raw;
  },
  z.enum(DELIVERY_STATUS_VALUES, {
    error: `status harus salah satu dari: ${DELIVERY_STATUS_VALUES.join(", ")} (atau DISPATCHED).`,
  }),
);

export const listDeliveryOrdersQuerySchema = z.object({
  salesOrderId: queryBigIntIdSchema("salesOrderId").optional(),
  customerId: queryBigIntIdSchema("customerId").optional(),
  status: queryDeliveryStatusSchema.optional(),
  page: queryPositivePageSchema,
  limit: queryLimitSchema,
  cursor: z
    .string({ error: "cursor harus berupa string." })
    .trim()
    .optional(),
});

const optionalTrimmedText = (label, maxLen = 500) =>
  z
    .union([
      z
        .string({ error: `${label} harus berupa string atau null.` })
        .trim()
        .max(maxLen, { error: `${label} maksimal ${maxLen} karakter.` }),
      z.null(),
    ])
    .transform((val) => (val === null || val === "" ? null : val))
    .optional();

const carrierInputObjectSchema = z.strictObject(
  {
    carrierId: positiveIntField("carrier.carrierId").optional(),
    carrierCode: z
      .string({ error: "carrierCode harus berupa string." })
      .trim()
      .min(2, { error: "carrierCode minimal 2 karakter." })
      .max(50, { error: "carrierCode maksimal 50 karakter." })
      .regex(/^[A-Za-z0-9._-]+$/, {
        error:
          "carrierCode hanya boleh memuat huruf, angka, titik, garis bawah, atau tanda hubung.",
      })
      .optional(),
    carrierName: z
      .string({ error: "carrierName harus berupa string." })
      .trim()
      .min(2, { error: "carrierName minimal 2 karakter." })
      .max(150, { error: "carrierName maksimal 150 karakter." })
      .optional(),
    vehiclePlate: optionalTrimmedText("vehiclePlate", 30),
    driverName: optionalTrimmedText("driverName", 120),
    trackingNumber: optionalTrimmedText("trackingNumber", 100),
    route: optionalTrimmedText("route", 150),
  },
  { error: "Objek carrier memuat properti yang tidak valid." },
);

const deliveryOrderItemInputSchema = z
  .strictObject(
    {
      salesOrderItemId: positiveIntField("salesOrderItemId").optional(),
      soDetailId: positiveIntField("soDetailId").optional(),
      productId: positiveIntField("productId").optional(),
      quantity: z
        .number({ error: "quantity wajib berupa bilangan bulat positif." })
        .int({ error: "quantity harus berupa bilangan bulat." })
        .min(1, { error: "quantity kirim tiap item harus > 0." })
        .max(1000000000, { error: "quantity melebihi batas maksimum." }),
    },
    { error: "Item pengiriman tidak valid atau memuat field asing." },
  )
  .refine(
    (item) =>
      item.salesOrderItemId !== undefined ||
      item.soDetailId !== undefined ||
      item.productId !== undefined,
    {
      error:
        "Setiap item pengiriman wajib menyertakan salesOrderItemId (soDetailId) atau productId.",
    },
  );

export const createDeliveryOrderBodySchema = z
  .strictObject(
    {
      salesOrderId: positiveIntField("salesOrderId").optional(),
      soId: positiveIntField("soId").optional(),
      doNumber: z
        .string({ error: "doNumber harus berupa string." })
        .trim()
        .min(3, { error: "doNumber minimal 3 karakter." })
        .max(60, { error: "doNumber maksimal 60 karakter." })
        .regex(/^[A-Za-z0-9._/-]+$/, {
          error:
            "doNumber hanya boleh memuat huruf, angka, titik, garis miring, garis bawah, atau tanda hubung.",
        })
        .optional(),
      deliveryDate: createBusinessDateSchema("deliveryDate").optional(),
      carrierId: positiveIntField("carrierId").optional(),
      carrier: carrierInputObjectSchema.optional(),
      warehouseId: z
        .union([
          positiveIntField("warehouseId"),
          z
            .string({ error: "warehouseId harus berupa angka atau kode gudang." })
            .trim()
            .min(1, { error: "warehouseId tidak boleh kosong." })
            .max(50, { error: "warehouseId maksimal 50 karakter." }),
        ])
        .optional(),
      items: z
        .array(deliveryOrderItemInputSchema, {
          error: "items wajib berupa array daftar barang yang dikirim.",
        })
        .min(1, { error: "Delivery Order wajib memuat minimal 1 item." })
        .max(200, { error: "Delivery Order maksimal memuat 200 item." }),
      notes: optionalTrimmedText("notes", 500),
    },
    {
      error:
        "Payload pembuatan Delivery Order tidak valid atau memuat field yang tidak diizinkan.",
    },
  )
  .superRefine((payload, ctx) => {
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

    const effectiveCarrierId = payload.carrierId ?? payload.carrier?.carrierId;
    if (
      payload.carrier &&
      !effectiveCarrierId &&
      !payload.carrier.carrierName
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["carrier", "carrierName"],
        message:
          "carrier.carrierName wajib diisi apabila carrierId tidak disertakan.",
      });
    }

    const seenDetailIds = new Set();
    const seenProductIds = new Set();

    payload.items.forEach((item, index) => {
      const detailId = item.salesOrderItemId ?? item.soDetailId;
      if (
        item.salesOrderItemId !== undefined &&
        item.soDetailId !== undefined &&
        item.salesOrderItemId !== item.soDetailId
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["items", index, "salesOrderItemId"],
          message: "salesOrderItemId dan soDetailId tidak cocok.",
        });
      }

      if (detailId !== undefined) {
        if (seenDetailIds.has(detailId)) {
          ctx.addIssue({
            code: "custom",
            path: ["items", index, "salesOrderItemId"],
            message: `salesOrderItemId ${detailId} duplikat dalam satu pengiriman.`,
          });
        }
        seenDetailIds.add(detailId);
      }

      if (item.productId !== undefined) {
        if (seenProductIds.has(item.productId)) {
          ctx.addIssue({
            code: "custom",
            path: ["items", index, "productId"],
            message: `productId ${item.productId} duplikat dalam satu pengiriman.`,
          });
        }
        seenProductIds.add(item.productId);
      }
    });
  });

export const signDeliveryOrderBodySchema = z
  .strictObject(
    {
      receiverName: z
        .string({ error: "receiverName wajib berupa string." })
        .trim()
        .min(2, { error: "receiverName minimal 2 karakter." })
        .max(150, { error: "receiverName maksimal 150 karakter." })
        .optional(),
      signedByName: z
        .string({ error: "signedByName harus berupa string." })
        .trim()
        .min(2, { error: "signedByName minimal 2 karakter." })
        .max(150, { error: "signedByName maksimal 150 karakter." })
        .optional(),
      signedAt: z
        .string({ error: "signedAt harus berupa ISO-8601 timestamp string." })
        .trim()
        .refine((val) => !Number.isNaN(Date.parse(val)), {
          error: "signedAt harus berformat ISO-8601 timestamp yang valid.",
        })
        .optional(),
      signedDoDate: createBusinessDateSchema("signedDoDate").optional(),
      proofUrl: z
        .string({ error: "proofUrl harus berupa string URL atau kode referensi." })
        .trim()
        .min(3, { error: "proofUrl minimal 3 karakter." })
        .max(500, { error: "proofUrl maksimal 500 karakter." })
        .optional(),
      signedDocumentRef: z
        .string({
          error: "signedDocumentRef harus berupa string URL atau kode referensi.",
        })
        .trim()
        .min(3, { error: "signedDocumentRef minimal 3 karakter." })
        .max(500, { error: "signedDocumentRef maksimal 500 karakter." })
        .optional(),
      signedDoFile: z
        .string({
          error: "signedDoFile harus berupa string URL atau kode referensi.",
        })
        .trim()
        .min(3, { error: "signedDoFile minimal 3 karakter." })
        .max(500, { error: "signedDoFile maksimal 500 karakter." })
        .optional(),
      notes: optionalTrimmedText("notes", 500),
      expectedVersion: z
        .number({ error: "expectedVersion harus berupa bilangan bulat >= 1." })
        .int({ error: "expectedVersion harus berupa bilangan bulat." })
        .min(1, { error: "expectedVersion minimal bernilai 1." })
        .optional(),
    },
    {
      error:
        "Payload konfirmasi Signed DO tidak valid atau memuat field yang tidak diizinkan.",
    },
  )
  .superRefine((payload, ctx) => {
    const resolvedReceiver = payload.receiverName ?? payload.signedByName;
    if (!resolvedReceiver) {
      ctx.addIssue({
        code: "custom",
        path: ["receiverName"],
        message: "receiverName (nama penerima barang) wajib diisi.",
      });
    }

    const resolvedProof =
      payload.proofUrl ?? payload.signedDocumentRef ?? payload.signedDoFile;
    if (!resolvedProof) {
      ctx.addIssue({
        code: "custom",
        path: ["proofUrl"],
        message:
          "proofUrl atau signedDocumentRef wajib diisi (minimal 3 karakter) sebagai bukti Surat Jalan bertanda tangan untuk prasyarat 3-way matching Invoice.",
      });
    }
  });
