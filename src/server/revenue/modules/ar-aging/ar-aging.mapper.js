/**
 * Mapper Row DB (`ar_aging_reviews`) <-> DTO JSON API
 * menggunakan IDR minor units integer (`BigInt`-safe via `money.bridge.js`).
 */

import { numericStringToMinor } from "../../core-bridge/money.bridge.js";
import { toUtcIsoTimestamp } from "../../lib/dates.js";

/**
 * Memetakan baris `public.ar_aging_reviews` menjadi DTO tinjauan umur piutang.
 * @param {Record<string, any>} row
 * @param {{ includeSnapshot?: boolean }} [options]
 */
export function mapArAgingReviewRowToDto(row, { includeSnapshot = true } = {}) {
  const reviewId = Number(row.review_id);
  const buckets = {
    current: numericStringToMinor(row.bucket_current, "current"),
    days1To30: numericStringToMinor(row.bucket_1_30, "days1To30"),
    days31To60: numericStringToMinor(row.bucket_31_60, "days31To60"),
    days61To90: numericStringToMinor(row.bucket_61_90, "days61To90"),
    over90: numericStringToMinor(row.bucket_over_90, "over90"),
    totalOutstanding: numericStringToMinor(
      row.total_outstanding,
      "totalOutstanding",
    ),
  };

  const dto = {
    id: reviewId,
    reviewId,
    reviewNumber: row.review_number,
    asOfDate: row.as_of_date,
    customerFilterId:
      row.customer_filter_id !== undefined && row.customer_filter_id !== null
        ? Number(row.customer_filter_id)
        : null,
    currency: "IDR",
    totalOpenInvoices: Number(row.total_open_invoices ?? 0),
    buckets,
    summary: buckets,
    status: row.review_status,
    reviewStatus: row.review_status,
    notes: row.notes ?? null,
    createdByUserId: row.created_by,
    reviewedByUserId: row.reviewed_by ?? null,
    reviewedAt: toUtcIsoTimestamp(row.reviewed_at),
    approvalNotes: row.approval_notes ?? null,
    version: Number(row.version),
    createdAt: toUtcIsoTimestamp(row.created_at),
    updatedAt: toUtcIsoTimestamp(row.updated_at),
  };

  if (includeSnapshot) {
    return {
      ...dto,
      snapshot: row.snapshot_payload ?? null,
    };
  }

  return dto;
}
