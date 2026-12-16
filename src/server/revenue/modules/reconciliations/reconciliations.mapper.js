/**
 * Mapper Row DB (`reconciliations`, `reconciliation_items`) <-> DTO JSON API
 * menggunakan IDR minor units integer (`BigInt`-safe via `money.bridge.js`).
 */

import {
  fromMinorBigIntToSafeInt,
  numericStringToMinor,
  numericStringToMinorBigInt,
} from "../../core-bridge/money.bridge.js";
import { toUtcIsoTimestamp } from "../../lib/dates.js";

function unwrapSingleRelation(rel) {
  if (!rel) return null;
  return Array.isArray(rel) ? (rel[0] ?? null) : rel;
}

/**
 * Memetakan satu baris `public.reconciliation_items` ke DTO detail baris rekonsiliasi.
 * @param {Record<string, any>} row
 */
export function mapReconciliationItemRowToDto(row) {
  const receiptRel = unwrapSingleRelation(row.cash_receipts);
  const systemAmountMinor = numericStringToMinor(
    row.system_amount,
    "systemAmount",
  );
  const statementAmountMinor = numericStringToMinor(
    row.statement_amount,
    "statementAmount",
  );
  const varianceAmountMinor = numericStringToMinor(
    row.variance_amount,
    "varianceAmount",
  );

  return {
    id:
      row.item_id !== undefined && row.item_id !== null
        ? Number(row.item_id)
        : null,
    itemId:
      row.item_id !== undefined && row.item_id !== null
        ? Number(row.item_id)
        : null,
    reconciliationId: Number(row.reconciliation_id),
    statementId:
      row.statement_id !== undefined && row.statement_id !== null
        ? Number(row.statement_id)
        : null,
    statementRef: row.statement_ref,
    transactionDate: row.transaction_date,
    description: row.description ?? null,
    matchedReceiptId: Number(row.matched_receipt_id),
    matchedReceiptNumber:
      receiptRel?.receipt_number ?? row.matched_receipt_number ?? null,
    systemAmount: systemAmountMinor,
    statementAmount: statementAmountMinor,
    amount: statementAmountMinor,
    varianceAmount: varianceAmountMinor,
    status: row.line_status,
    lineStatus: row.line_status,
    createdAt: toUtcIsoTimestamp(row.created_at),
  };
}

/**
 * Memetakan baris `public.reconciliations` beserta daftar baris `reconciliation_items` ke DTO lengkap.
 * @param {{
 *   reconRow: Record<string, any>,
 *   itemRows?: Array<Record<string, any>>,
 *   metaOverlay?: Record<string, any> | null,
 *   includeItems?: boolean
 * }} params
 */
export function mapReconciliationToDto({
  reconRow,
  itemRows = [],
  metaOverlay = null,
  includeItems = true,
}) {
  const reconId = Number(reconRow.reconciliation_id);
  const totalSystemBig = numericStringToMinorBigInt(
    reconRow.book_balance,
    "totalSystemAmount",
  );
  const totalBankBig = numericStringToMinorBigInt(
    reconRow.bank_balance,
    "totalBankAmount",
  );
  const totalVarianceBig =
    reconRow.total_variance !== undefined && reconRow.total_variance !== null
      ? numericStringToMinorBigInt(reconRow.total_variance, "totalVariance")
      : totalBankBig - totalSystemBig;

  const effectiveItems =
    itemRows.length > 0
      ? itemRows.map(mapReconciliationItemRowToDto)
      : (metaOverlay?.items ?? []);

  const totalMatchedCount =
    reconRow.total_matched_count !== undefined &&
    reconRow.total_matched_count !== null
      ? Number(reconRow.total_matched_count)
      : (metaOverlay?.totalMatchedCount ??
        effectiveItems.filter((it) => it.status === "MATCHED").length);

  const totalDiscrepancyCount =
    reconRow.total_discrepancy_count !== undefined &&
    reconRow.total_discrepancy_count !== null
      ? Number(reconRow.total_discrepancy_count)
      : (metaOverlay?.totalDiscrepancyCount ??
        effectiveItems.filter((it) => it.status === "DISCREPANCY").length);

  const dto = {
    id: reconId,
    reconciliationId: reconId,
    reconciliationNumber:
      reconRow.reconciliation_number ??
      metaOverlay?.reconciliationNumber ??
      `REC-#${reconId}`,
    reconType: reconRow.recon_type,
    bankAccountRef:
      reconRow.bank_account_ref ?? metaOverlay?.bankAccountRef ?? null,
    period: reconRow.period,
    periodStart: reconRow.period_start ?? metaOverlay?.periodStart ?? null,
    periodEnd: reconRow.period_end ?? metaOverlay?.periodEnd ?? null,
    currency: "IDR",
    totalMatchedCount,
    totalDiscrepancyCount,
    totalSystemAmount: fromMinorBigIntToSafeInt(
      totalSystemBig,
      "totalSystemAmount",
    ),
    totalBankAmount: fromMinorBigIntToSafeInt(totalBankBig, "totalBankAmount"),
    totalVariance: fromMinorBigIntToSafeInt(totalVarianceBig, "totalVariance"),
    status: reconRow.recon_status,
    notes: reconRow.notes ?? metaOverlay?.notes ?? null,
    createdByUserId: reconRow.prepared_by,
    version: Number(reconRow.version),
    createdAt: toUtcIsoTimestamp(reconRow.created_at),
    updatedAt: toUtcIsoTimestamp(reconRow.updated_at),
  };

  if (includeItems) {
    return {
      ...dto,
      items: effectiveItems,
      statementEntries: effectiveItems,
    };
  }

  return dto;
}
