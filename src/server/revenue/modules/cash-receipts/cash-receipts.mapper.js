/**
 * Mapper Row DB (`cash_receipts`, `receipt_allocations`) <-> DTO JSON API
 * menggunakan IDR minor units integer via `money.bridge.js`.
 */

import { numericStringToMinor } from "../../core-bridge/money.bridge.js";
import { toUtcIsoTimestamp } from "../../lib/dates.js";

function unwrapSingleRelation(rel) {
  if (!rel) return null;
  return Array.isArray(rel) ? (rel[0] ?? null) : rel;
}

/**
 * Memetakan baris `public.receipt_allocations` ke DTO alokasi faktur.
 * @param {Record<string, any>} row
 */
export function mapReceiptAllocationRowToDto(row) {
  const invRel = unwrapSingleRelation(row.invoices);
  const allocatedMinor = numericStringToMinor(
    row.applied_amount,
    "allocatedAmount",
  );

  return {
    id:
      row.allocation_id !== undefined && row.allocation_id !== null
        ? Number(row.allocation_id)
        : null,
    allocationId:
      row.allocation_id !== undefined && row.allocation_id !== null
        ? Number(row.allocation_id)
        : null,
    receiptId: Number(row.receipt_id),
    invoiceId: Number(row.invoice_id),
    invoiceNumber: invRel?.invoice_number ?? row.invoice_number ?? null,
    allocatedAmount: allocatedMinor,
    amount: allocatedMinor,
    createdAt: toUtcIsoTimestamp(row.created_at),
  };
}

/**
 * Memetakan baris `public.cash_receipts` beserta customer & `receipt_allocations` ke DTO lengkap.
 * @param {{
 *   receiptRow: Record<string, any>,
 *   metaOverlay?: Record<string, any> | null
 * }} params
 */
export function mapCashReceiptToDto({ receiptRow, metaOverlay = null }) {
  const customerRel = unwrapSingleRelation(receiptRow.customers);
  const rawAllocations = Array.isArray(receiptRow.receipt_allocations)
    ? receiptRow.receipt_allocations
    : [];

  const totalAmountMinor = numericStringToMinor(
    receiptRow.amount_received,
    "totalAmount",
  );
  const bankRefNumber =
    receiptRow.bank_reference_number ??
    metaOverlay?.bankReferenceNumber ??
    receiptRow.proof_reference ??
    null;

  const reconciliationStatus =
    receiptRow.reconciliation_status ??
    metaOverlay?.reconciliationStatus ??
    (receiptRow.statement_id || receiptRow.reconciliation_id
      ? "RECONCILED"
      : "UNRECONCILED");

  const receiptId = Number(receiptRow.receipt_id);

  return {
    id: receiptId,
    receiptId,
    receiptNumber: receiptRow.receipt_number,
    customerId: Number(receiptRow.customer_id),
    customerName: customerRel?.customer_name ?? metaOverlay?.customerName ?? null,
    receiptDate: receiptRow.receipt_date,
    receivedAt:
      toUtcIsoTimestamp(receiptRow.received_at) ??
      metaOverlay?.receivedAt ??
      toUtcIsoTimestamp(receiptRow.created_at),
    paymentMethod: receiptRow.payment_method,
    bankAccountRef:
      receiptRow.bank_account_ref ?? metaOverlay?.bankAccountRef ?? null,
    bankReferenceNumber: bankRefNumber,
    bankReference: bankRefNumber,
    totalAmount: totalAmountMinor,
    currency: "IDR",
    status: receiptRow.receipt_status,
    reconciliationStatus,
    reconciliationId:
      receiptRow.reconciliation_id !== undefined &&
      receiptRow.reconciliation_id !== null
        ? Number(receiptRow.reconciliation_id)
        : (metaOverlay?.reconciliationId ?? null),
    statementId:
      receiptRow.statement_id !== undefined && receiptRow.statement_id !== null
        ? Number(receiptRow.statement_id)
        : null,
    notes: receiptRow.notes ?? metaOverlay?.notes ?? null,
    allocations: rawAllocations.map(mapReceiptAllocationRowToDto),
    createdByUserId: receiptRow.input_by,
    version: Number(receiptRow.version),
    createdAt: toUtcIsoTimestamp(receiptRow.created_at),
    updatedAt: toUtcIsoTimestamp(receiptRow.updated_at),
  };
}
