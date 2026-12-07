/**
 * Mapper Row DB `public.customers` <-> DTO API JSON (camelCase + IDR minor units)
 */

import {
  minorToNumericString,
  numericStringToMinor,
} from "../../core-bridge/money.bridge.js";
import { toUtcIsoTimestamp } from "../../lib/dates.js";

/**
 * Mengonversi baris tabel `public.customers` menjadi objek DTO JSON untuk response API.
 * @param {Record<string, any>} row
 * @param {number} [activeExposureMinor]
 */
export function mapCustomerRowToDto(row, activeExposureMinor = 0) {
  return {
    customerId: Number(row.customer_id),
    customerCode: row.customer_code,
    customerName: row.customer_name,
    billingAddress: row.billing_address,
    shippingAddress: row.shipping_address,
    taxId: row.tax_id ?? null,
    customerType: row.customer_type,
    region: row.region,
    paymentTermDays: Number(row.payment_term_days),
    creditLimit: numericStringToMinor(row.credit_limit, "creditLimit"),
    activeExposure: Number.isSafeInteger(activeExposureMinor)
      ? activeExposureMinor
      : 0,
    customerStatus: row.customer_status,
    version: Number(row.version),
    createdAt: toUtcIsoTimestamp(row.created_at),
    updatedAt: toUtcIsoTimestamp(row.updated_at),
  };
}

/**
 * Membangun payload INSERT snake_case untuk tabel `public.customers`.
 * @param {{
 *   customerCode: string,
 *   customerName: string,
 *   billingAddress: string,
 *   shippingAddress: string,
 *   taxId?: string | null,
 *   customerType: string,
 *   region: string,
 *   paymentTermDays?: number,
 *   creditLimit?: number,
 *   customerStatus?: string
 * }} validatedInput
 */
export function buildCustomerInsertRow(validatedInput) {
  return {
    customer_code: validatedInput.customerCode,
    customer_name: validatedInput.customerName,
    billing_address: validatedInput.billingAddress,
    shipping_address: validatedInput.shippingAddress,
    tax_id: validatedInput.taxId ?? null,
    customer_type: validatedInput.customerType,
    region: validatedInput.region,
    payment_term_days: validatedInput.paymentTermDays ?? 0,
    credit_limit: minorToNumericString(
      validatedInput.creditLimit ?? 0,
      "creditLimit",
    ),
    customer_status: validatedInput.customerStatus ?? "ACTIVE",
  };
}

/**
 * Membangun payload UPDATE parsial snake_case untuk tabel `public.customers`
 * beserta kenaikan `version = expectedVersion + 1`.
 * @param {Record<string, any>} validatedPatch
 */
export function buildCustomerUpdatePatch(validatedPatch) {
  /** @type {Record<string, any>} */
  const dbPatch = {
    version: validatedPatch.expectedVersion + 1,
  };

  if (validatedPatch.customerName !== undefined) {
    dbPatch.customer_name = validatedPatch.customerName;
  }
  if (validatedPatch.billingAddress !== undefined) {
    dbPatch.billing_address = validatedPatch.billingAddress;
  }
  if (validatedPatch.shippingAddress !== undefined) {
    dbPatch.shipping_address = validatedPatch.shippingAddress;
  }
  if (validatedPatch.taxId !== undefined) {
    dbPatch.tax_id = validatedPatch.taxId;
  }
  if (validatedPatch.customerType !== undefined) {
    dbPatch.customer_type = validatedPatch.customerType;
  }
  if (validatedPatch.region !== undefined) {
    dbPatch.region = validatedPatch.region;
  }
  if (validatedPatch.paymentTermDays !== undefined) {
    dbPatch.payment_term_days = validatedPatch.paymentTermDays;
  }
  if (validatedPatch.creditLimit !== undefined) {
    dbPatch.credit_limit = minorToNumericString(
      validatedPatch.creditLimit,
      "creditLimit",
    );
  }
  if (validatedPatch.customerStatus !== undefined) {
    dbPatch.customer_status = validatedPatch.customerStatus;
  }

  return dbPatch;
}
