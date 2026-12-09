/**
 * Business Service — Modul Rekonsiliasi Bank (Sesi 5)
 *
 * Menegakkan:
 * 1. Setiap `matchedReceiptId` wajib ada (`404 CASH_RECEIPT_NOT_FOUND`) dan belum pernah
 *    direkonsiliasi (`409 RECEIPT_ALREADY_RECONCILED`).
 * 2. Kalkulasi deterministik berbasis `BigInt` (`statementAmount - receipt.totalAmount`):
 *    - Selisih `0n` -> `MATCHED`
 *    - Selisih `!== 0n` -> `DISCREPANCY` dengan pencatatan `varianceAmount` (mis. potongan biaya admin bank).
 * 3. Memperbarui `reconciliationStatus` pada setiap `cash_receipt` menjadi `'RECONCILED'` secara atomik.
 */

import { randomBytes } from "node:crypto";
import { appendAuditLog } from "../../core-bridge/audit.bridge.js";
import {
  fromMinorBigIntToSafeInt,
  numericStringToMinorBigInt,
  toMinorBigInt,
} from "../../core-bridge/money.bridge.js";
import { conflictError, notFoundError } from "../../lib/errors.js";
import { decodeCursor, sliceCursorPage } from "../../lib/pagination.js";
import {
  validateBigIntPathParam,
  validateWithSchema,
} from "../../lib/validation.js";
import { mapReconciliationToDto } from "./reconciliations.mapper.js";
import {
  createBankReconciliationAtomicTx,
  findReconciliationById,
  findReconciliationsPage,
  findReconciliationValidationContext,
  getReconMetaOverlay,
} from "./reconciliations.repository.js";
import {
  createReconciliationBodySchema,
  listReconciliationsQuerySchema,
} from "./reconciliations.schema.js";

function generateReconciliationNumber(periodEnd) {
  const compactDate = periodEnd.replaceAll("-", "");
  const suffix = randomBytes(3).toString("hex").toUpperCase();
  return `REC-${compactDate}-${suffix}`;
}

/**
 * Memproses sesi Rekonsiliasi Mutasi Bank baru secara atomik
 * (`POST /api/revenue/reconciliations`).
 *
 * @param {unknown} rawBody
 * @param {{ userId: string, role: string }} actor
 * @param {string | null} [idempotencyKey]
 */
export async function createBankReconciliation(
  rawBody,
  actor,
  idempotencyKey = null,
) {
  const input = validateWithSchema(createReconciliationBodySchema, rawBody);

  const receiptIds = input.statementEntries.map((e) => e.matchedReceiptId);
  const statementRefs = input.statementEntries.map((e) => e.statementRef);

  const ctx = await findReconciliationValidationContext({
    receiptIds,
    statementRefs,
  });

  for (const ref of statementRefs) {
    if (ctx.existingStatementRefs.has(ref)) {
      throw conflictError(
        `Referensi mutasi rekening koran "${ref}" sudah pernah direkonsiliasi sebelumnya.`,
        "DUPLICATE_STATEMENT_REF",
        { statementEntries: [`statementRef "${ref}" sudah terdaftar.`] },
      );
    }
  }

  const receiptByIdMap = new Map(
    ctx.receiptRows.map((row) => [Number(row.receipt_id), row]),
  );

  let totalSystemBig = 0n;
  let totalBankBig = 0n;
  let totalMatchedCount = 0;
  let totalDiscrepancyCount = 0;

  /** @type {Array<any>} */
  const evaluatedItems = [];

  for (const entry of input.statementEntries) {
    const receiptRow = receiptByIdMap.get(entry.matchedReceiptId);
    if (!receiptRow) {
      throw notFoundError(
        `Cash Receipt dengan ID ${entry.matchedReceiptId} tidak ditemukan.`,
        "CASH_RECEIPT_NOT_FOUND",
      );
    }

    if (
      receiptRow.receipt_status === "CANCELLED" ||
      receiptRow.receipt_status === "REJECTED"
    ) {
      throw conflictError(
        `Cash Receipt ${receiptRow.receipt_number} berstatus ${receiptRow.receipt_status} sehingga tidak dapat direkonsiliasi.`,
        "INVALID_RECEIPT_STATUS",
      );
    }

    if (ctx.alreadyReconciledReceiptIds.has(entry.matchedReceiptId)) {
      throw conflictError(
        `Cash Receipt ${receiptRow.receipt_number} (ID #${entry.matchedReceiptId}) sudah pernah direkonsiliasi.`,
        "RECEIPT_ALREADY_RECONCILED",
      );
    }

    const systemAmountBig = numericStringToMinorBigInt(
      receiptRow.amount_received,
      "systemAmount",
    );
    const statementAmountBig = toMinorBigInt(entry.amount, "statementAmount");
    const varianceBig = statementAmountBig - systemAmountBig;
    const lineStatus = varianceBig === 0n ? "MATCHED" : "DISCREPANCY";

    if (lineStatus === "MATCHED") {
      totalMatchedCount += 1;
    } else {
      totalDiscrepancyCount += 1;
    }

    totalSystemBig += systemAmountBig;
    totalBankBig += statementAmountBig;

    evaluatedItems.push({
      statementRef: entry.statementRef,
      transactionDate: entry.transactionDate,
      description: entry.description ?? null,
      matchedReceiptId: entry.matchedReceiptId,
      matchedReceiptNumber: receiptRow.receipt_number,
      systemAmountMinor: fromMinorBigIntToSafeInt(
        systemAmountBig,
        "systemAmount",
      ),
      statementAmountMinor: fromMinorBigIntToSafeInt(
        statementAmountBig,
        "statementAmount",
      ),
      varianceAmountMinor: fromMinorBigIntToSafeInt(
        varianceBig,
        "varianceAmount",
      ),
      lineStatus,
      prevStatementId:
        receiptRow.statement_id !== null ? Number(receiptRow.statement_id) : null,
      prevVersion: Number(receiptRow.version),
    });
  }

  const totalVarianceBig = totalBankBig - totalSystemBig;
  const period = input.periodStart.slice(0, 7); // YYYY-MM sesuai constraint 010
  const reconciliationNumber = generateReconciliationNumber(input.periodEnd);

  const { reconciliationId } = await createBankReconciliationAtomicTx({
    reconciliationNumber,
    bankAccountRef: input.bankAccountRef,
    period,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    totalSystemAmountMinor: fromMinorBigIntToSafeInt(
      totalSystemBig,
      "totalSystemAmount",
    ),
    totalBankAmountMinor: fromMinorBigIntToSafeInt(
      totalBankBig,
      "totalBankAmount",
    ),
    totalVarianceMinor: fromMinorBigIntToSafeInt(
      totalVarianceBig,
      "totalVariance",
    ),
    totalMatchedCount,
    totalDiscrepancyCount,
    notes: input.notes ?? null,
    actorUserId: actor.userId,
    evaluatedItems,
  });

  const finalDto = await getReconciliationDetail(String(reconciliationId));

  await appendAuditLog({
    actor,
    action: "BANK_RECONCILIATION_COMPLETED",
    entityType: "reconciliations",
    entityId: finalDto.id,
    before: null,
    after: finalDto,
    metadata: {
      idempotencyKey,
      totalMatchedCount,
      totalDiscrepancyCount,
      totalVariance: finalDto.totalVariance,
    },
  });

  return finalDto;
}

/**
 * Mengambil daftar Reconciliations terfilter & terpaginasi (`GET /api/revenue/reconciliations`).
 * @param {URLSearchParams} searchParams
 */
export async function listReconciliations(searchParams) {
  const rawQuery = {
    bankAccountRef: searchParams.get("bankAccountRef") ?? undefined,
    period: searchParams.get("period") ?? undefined,
    page: searchParams.get("page") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
    cursor: searchParams.get("cursor") ?? undefined,
  };

  const query = validateWithSchema(listReconciliationsQuerySchema, rawQuery);
  const afterReconciliationId = decodeCursor(query.cursor);

  const { rows, total } = await findReconciliationsPage({
    bankAccountRef: query.bankAccountRef,
    period: query.period,
    page: query.page,
    limit: query.limit,
    afterReconciliationId,
  });

  const { pageRows, nextCursor } = sliceCursorPage(
    rows,
    query.limit,
    (row) => row.reconciliation_id,
  );

  const items = pageRows.map((reconRow) =>
    mapReconciliationToDto({
      reconRow,
      itemRows: Array.isArray(reconRow.reconciliation_items)
        ? reconRow.reconciliation_items
        : [],
      metaOverlay: getReconMetaOverlay(reconRow.reconciliation_id),
      includeItems: true,
    }),
  );

  return {
    items,
    total,
    nextCursor,
  };
}

/**
 * Mengambil detail lengkap satu sesi Rekonsiliasi Bank berdasarkan `id`
 * (`GET /api/revenue/reconciliations/[id]`).
 * @param {unknown} rawId
 */
export async function getReconciliationDetail(rawId) {
  const reconId = validateBigIntPathParam(rawId, "id");
  const found = await findReconciliationById(reconId);

  if (!found) {
    throw notFoundError(
      `Rekonsiliasi dengan ID ${reconId} tidak ditemukan.`,
      "RECONCILIATION_NOT_FOUND",
    );
  }

  return mapReconciliationToDto({
    reconRow: found,
    itemRows: Array.isArray(found.reconciliation_items)
      ? found.reconciliation_items
      : [],
    metaOverlay: getReconMetaOverlay(reconId),
    includeItems: true,
  });
}
