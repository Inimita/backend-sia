/**
 * Repository Akses Data & Transaksi Atomik — Modul Rekonsiliasi Bank (`reconciliations`)
 * Mendukung RPC PL/pgSQL atomik (`013_cash_receipts_reconciliations_ar_aging.sql`)
 * dengan fallback kompensasi penuh ke skema dasar `010_revenue_tables.sql`.
 */

import { minorToNumericString } from "../../core-bridge/money.bridge.js";
import { getSupabaseAdmin } from "../../infra/supabase-admin.js";
import {
  conflictError,
  mapDatabaseError,
  notFoundError,
} from "../../lib/errors.js";
import {
  getCashReceiptMetaOverlay,
  saveCashReceiptMetaOverlay,
} from "../cash-receipts/cash-receipts.repository.js";

const RECON_RELATIONAL_SELECT = [
  "*",
  "reconciliation_items(item_id, reconciliation_id, statement_id, statement_ref, transaction_date, description, matched_receipt_id, system_amount, statement_amount, variance_amount, line_status, created_at, cash_receipts(receipt_id, receipt_number))",
].join(", ");

function getReconMetaOverlayStore() {
  if (!globalThis.__revenueReconMetaOverlay) {
    globalThis.__revenueReconMetaOverlay = new Map();
  }
  return globalThis.__revenueReconMetaOverlay;
}

export function saveReconMetaOverlay(reconciliationId, patch) {
  const store = getReconMetaOverlayStore();
  const key = String(reconciliationId);
  const prev = store.get(key) ?? {};
  store.set(key, { ...prev, ...patch });
}

export function getReconMetaOverlay(reconciliationId) {
  return getReconMetaOverlayStore().get(String(reconciliationId)) ?? null;
}

function isMissingRpcFunctionError(error) {
  if (!error) return false;
  const code = String(error.code ?? "");
  const msg = String(error.message ?? "").toLowerCase();
  return (
    code === "PGRST202" ||
    code === "42883" ||
    msg.includes("could not find the function")
  );
}

function isMissingOptionalSchemaError(error) {
  if (!error) return false;
  const code = String(error.code ?? "");
  const msg = String(error.message ?? "").toLowerCase();
  return (
    code === "42P01" ||
    code === "42703" ||
    code === "PGRST200" ||
    code === "PGRST204" ||
    code === "PGRST205" ||
    msg.includes("reconciliation_items") ||
    msg.includes("bank_account_ref")
  );
}

function mapReconRpcError(rpcError) {
  const code = String(rpcError?.code ?? "");
  const msg = String(rpcError?.message ?? "");

  if (code === "P0002") {
    return notFoundError(
      `Cash Receipt yang dicocokkan tidak ditemukan (${msg}).`,
      "CASH_RECEIPT_NOT_FOUND",
    );
  }
  if (code === "P0003") {
    return conflictError(
      `Status Cash Receipt tidak valid untuk direkonsiliasi (${msg}).`,
      "INVALID_RECEIPT_STATUS",
    );
  }
  if (code === "P0005") {
    return conflictError(
      `Terdapat Cash Receipt yang sudah pernah direkonsiliasi (${msg}).`,
      "RECEIPT_ALREADY_RECONCILED",
    );
  }

  return mapDatabaseError(rpcError);
}

/**
 * Mengambil seluruh data `cash_receipts`, `reconciliation_items`, dan `bank_statements`
 * secara batch untuk memvalidasi kelayakan rekonsiliasi sebelum mutasi.
 *
 * @param {{ receiptIds: number[], statementRefs: string[] }} params
 */
export async function findReconciliationValidationContext({
  receiptIds,
  statementRefs,
}) {
  const supabase = getSupabaseAdmin();
  const receiptIdStrs = receiptIds.map(String);

  const [receiptsRes, existingStatementsRes, existingItemsRes] =
    await Promise.all([
      supabase.from("cash_receipts").select("*").in("receipt_id", receiptIdStrs),
      supabase
        .from("bank_statements")
        .select("statement_id, reference_no")
        .in("reference_no", statementRefs),
      supabase
        .from("reconciliation_items")
        .select("item_id, matched_receipt_id, statement_ref")
        .in("matched_receipt_id", receiptIdStrs),
    ]);

  if (receiptsRes.error) throw mapDatabaseError(receiptsRes.error);
  if (existingStatementsRes.error) {
    throw mapDatabaseError(existingStatementsRes.error);
  }
  if (
    existingItemsRes.error &&
    !isMissingOptionalSchemaError(existingItemsRes.error)
  ) {
    throw mapDatabaseError(existingItemsRes.error);
  }

  const alreadyReconciledReceiptIds = new Set();
  for (const row of receiptsRes.data ?? []) {
    const overlay = getCashReceiptMetaOverlay(row.receipt_id);
    if (
      row.reconciliation_status === "RECONCILED" ||
      row.reconciliation_id !== undefined && row.reconciliation_id !== null ||
      row.statement_id !== null ||
      overlay?.reconciliationStatus === "RECONCILED"
    ) {
      alreadyReconciledReceiptIds.add(Number(row.receipt_id));
    }
  }
  for (const item of existingItemsRes.data ?? []) {
    alreadyReconciledReceiptIds.add(Number(item.matched_receipt_id));
  }

  const existingStatementRefs = new Set(
    (existingStatementsRes.data ?? []).map((s) => String(s.reference_no)),
  );

  return {
    receiptRows: receiptsRes.data ?? [],
    alreadyReconciledReceiptIds,
    existingStatementRefs,
  };
}

/**
 * Mengeksekusi pembuatan Rekonsiliasi Bank, detail mutasi, serta pembaruan `reconciliation_status`
 * pada `cash_receipts` secara atomik.
 */
export async function createBankReconciliationAtomicTx({
  reconciliationNumber,
  bankAccountRef,
  period,
  periodStart,
  periodEnd,
  totalSystemAmountMinor,
  totalBankAmountMinor,
  totalVarianceMinor,
  totalMatchedCount,
  totalDiscrepancyCount,
  notes,
  actorUserId,
  evaluatedItems,
}) {
  const supabase = getSupabaseAdmin();
  const totalSystemNum = minorToNumericString(
    totalSystemAmountMinor,
    "totalSystemAmount",
  );
  const totalBankNum = minorToNumericString(
    totalBankAmountMinor,
    "totalBankAmount",
  );
  const totalVarianceNum = minorToNumericString(
    totalVarianceMinor,
    "totalVariance",
  );

  const rpcPayload = {
    p_reconciliation_number: reconciliationNumber,
    p_bank_account_ref: bankAccountRef,
    p_period: period,
    p_period_start: periodStart,
    p_period_end: periodEnd,
    p_total_system_amount: totalSystemNum,
    p_total_bank_amount: totalBankNum,
    p_total_variance: totalVarianceNum,
    p_total_matched_count: totalMatchedCount,
    p_total_discrepancy_count: totalDiscrepancyCount,
    p_notes: notes ?? null,
    p_actor_id: actorUserId,
    p_items: evaluatedItems.map((it) => ({
      statement_ref: it.statementRef,
      transaction_date: it.transactionDate,
      description: it.description ?? null,
      matched_receipt_id: it.matchedReceiptId,
      system_amount: minorToNumericString(it.systemAmountMinor, "systemAmount"),
      statement_amount: minorToNumericString(
        it.statementAmountMinor,
        "statementAmount",
      ),
      variance_amount: minorToNumericString(
        it.varianceAmountMinor,
        "varianceAmount",
      ),
      line_status: it.lineStatus,
    })),
  };

  const rpcRes = await supabase.rpc(
    "rev_create_bank_reconciliation_tx",
    rpcPayload,
  );

  if (!rpcRes.error) {
    const reconciliationId = Number(rpcRes.data?.reconciliation_id);
    for (const it of evaluatedItems) {
      saveCashReceiptMetaOverlay(it.matchedReceiptId, {
        reconciliationStatus: "RECONCILED",
        reconciliationId,
      });
    }
    saveReconMetaOverlay(reconciliationId, {
      reconciliationNumber,
      bankAccountRef,
      periodStart,
      periodEnd,
      totalMatchedCount,
      totalDiscrepancyCount,
      notes: notes ?? null,
    });
    return { reconciliationId };
  }

  if (!isMissingRpcFunctionError(rpcRes.error)) {
    throw mapReconRpcError(rpcRes.error);
  }

  // Fallback kompatibel skema dasar 010_revenue_tables.sql dengan kompensasi rollback penuh
  const { data: createdRecon, error: reconErr } = await supabase
    .from("reconciliations")
    .insert({
      recon_type: "BANK",
      period,
      book_balance: totalSystemNum,
      bank_balance: totalBankNum,
      recon_status: "APPROVED",
      prepared_by: actorUserId,
    })
    .select("reconciliation_id")
    .single();

  if (reconErr) throw mapDatabaseError(reconErr);
  const createdReconId = Number(createdRecon.reconciliation_id);
  /** @type {number[]} */
  const insertedStatementIds = [];
  /** @type {Array<{ receiptId: number, prevStatementId: number | null, prevVersion: number }>} */
  const touchedReceipts = [];

  try {
    const overlayItems = [];

    for (let idx = 0; idx < evaluatedItems.length; idx += 1) {
      const it = evaluatedItems[idx];
      let statementId = null;

      if (it.statementAmountMinor > 0) {
        const { data: stmtRow, error: stmtErr } = await supabase
          .from("bank_statements")
          .insert({
            bank_account: bankAccountRef,
            transaction_date: it.transactionDate,
            amount: minorToNumericString(
              it.statementAmountMinor,
              "statementAmount",
            ),
            reference_no: it.statementRef,
            source: "BANK_RECONCILIATION",
            match_status:
              it.lineStatus === "MATCHED" ? "MATCHED" : "PARTIALLY_MATCHED",
          })
          .select("statement_id")
          .single();

        if (stmtErr) throw mapDatabaseError(stmtErr);
        statementId = Number(stmtRow.statement_id);
        insertedStatementIds.push(statementId);
      }

      const itemInsertRes = await supabase
        .from("reconciliation_items")
        .insert({
          reconciliation_id: createdReconId,
          statement_id: statementId,
          statement_ref: it.statementRef,
          transaction_date: it.transactionDate,
          description: it.description ?? null,
          matched_receipt_id: it.matchedReceiptId,
          system_amount: minorToNumericString(
            it.systemAmountMinor,
            "systemAmount",
          ),
          statement_amount: minorToNumericString(
            it.statementAmountMinor,
            "statementAmount",
          ),
          variance_amount: minorToNumericString(
            it.varianceAmountMinor,
            "varianceAmount",
          ),
          line_status: it.lineStatus,
        })
        .select("item_id")
        .single();

      if (
        itemInsertRes.error &&
        !isMissingOptionalSchemaError(itemInsertRes.error)
      ) {
        throw mapDatabaseError(itemInsertRes.error);
      }

      // Perbarui cash_receipts (coba dengan kolom 013 dulu, fallback ke statement_id + version pada 010)
      const fullPatchRes = await supabase
        .from("cash_receipts")
        .update({
          reconciliation_status: "RECONCILED",
          reconciliation_id: createdReconId,
          statement_id: statementId ?? it.prevStatementId,
          version: it.prevVersion + 1,
        })
        .eq("receipt_id", String(it.matchedReceiptId));

      if (fullPatchRes.error) {
        if (!isMissingOptionalSchemaError(fullPatchRes.error)) {
          throw mapDatabaseError(fullPatchRes.error);
        }
        const basicPatchRes = await supabase
          .from("cash_receipts")
          .update({
            statement_id: statementId ?? it.prevStatementId,
            version: it.prevVersion + 1,
          })
          .eq("receipt_id", String(it.matchedReceiptId));
        if (basicPatchRes.error) throw mapDatabaseError(basicPatchRes.error);
      }

      touchedReceipts.push({
        receiptId: it.matchedReceiptId,
        prevStatementId: it.prevStatementId,
        prevVersion: it.prevVersion,
      });

      overlayItems.push({
        id: itemInsertRes.data?.item_id
          ? Number(itemInsertRes.data.item_id)
          : idx + 1,
        itemId: itemInsertRes.data?.item_id
          ? Number(itemInsertRes.data.item_id)
          : idx + 1,
        reconciliationId: createdReconId,
        statementId,
        statementRef: it.statementRef,
        transactionDate: it.transactionDate,
        description: it.description ?? null,
        matchedReceiptId: it.matchedReceiptId,
        matchedReceiptNumber: it.matchedReceiptNumber,
        systemAmount: it.systemAmountMinor,
        statementAmount: it.statementAmountMinor,
        amount: it.statementAmountMinor,
        varianceAmount: it.varianceAmountMinor,
        status: it.lineStatus,
        lineStatus: it.lineStatus,
        createdAt: new Date().toISOString(),
      });
    }

    for (const it of evaluatedItems) {
      saveCashReceiptMetaOverlay(it.matchedReceiptId, {
        reconciliationStatus: "RECONCILED",
        reconciliationId: createdReconId,
      });
    }

    saveReconMetaOverlay(createdReconId, {
      reconciliationNumber,
      bankAccountRef,
      periodStart,
      periodEnd,
      totalMatchedCount,
      totalDiscrepancyCount,
      notes: notes ?? null,
      items: overlayItems,
    });

    return { reconciliationId: createdReconId };
  } catch (fallbackErr) {
    for (const tr of touchedReceipts) {
      await supabase
        .from("cash_receipts")
        .update({
          statement_id: tr.prevStatementId,
          version: tr.prevVersion,
        })
        .eq("receipt_id", String(tr.receiptId));
    }
    await supabase
      .from("reconciliation_items")
      .delete()
      .eq("reconciliation_id", String(createdReconId));
    if (insertedStatementIds.length > 0) {
      await supabase
        .from("bank_statements")
        .delete()
        .in("statement_id", insertedStatementIds.map(String));
    }
    await supabase
      .from("reconciliations")
      .delete()
      .eq("reconciliation_id", String(createdReconId));
    throw fallbackErr;
  }
}

/**
 * Mengambil satu baris Rekonsiliasi beserta daftar `reconciliation_items`.
 * @param {string} reconciliationId
 */
export async function findReconciliationById(reconciliationId) {
  const supabase = getSupabaseAdmin();
  let res = await supabase
    .from("reconciliations")
    .select(RECON_RELATIONAL_SELECT)
    .eq("reconciliation_id", reconciliationId)
    .maybeSingle();

  if (res.error && isMissingOptionalSchemaError(res.error)) {
    res = await supabase
      .from("reconciliations")
      .select("*")
      .eq("reconciliation_id", reconciliationId)
      .maybeSingle();
  }

  if (res.error) throw mapDatabaseError(res.error);
  return res.data ?? null;
}

/**
 * Mengambil halaman daftar Reconciliations (`bankAccountRef`, `period`, `page`, `limit`, `cursor`).
 */
export async function findReconciliationsPage({
  bankAccountRef,
  period,
  page,
  limit,
  afterReconciliationId,
}) {
  const supabase = getSupabaseAdmin();

  const runQuery = async (with013) => {
    const applyFilters = (q) => {
      let builder = q.eq("recon_type", "BANK");
      if (period) {
        builder = builder.eq("period", period);
      }
      if (bankAccountRef && with013) {
        builder = builder.eq("bank_account_ref", bankAccountRef);
      }
      return builder;
    };

    const countQuery = applyFilters(
      supabase
        .from("reconciliations")
        .select("reconciliation_id", { count: "exact", head: true }),
    );

    const selectCols = with013 ? RECON_RELATIONAL_SELECT : "*";
    let dataQuery = applyFilters(
      supabase.from("reconciliations").select(selectCols),
    ).order("reconciliation_id", { ascending: true });

    if (afterReconciliationId !== null) {
      dataQuery = dataQuery
        .gt("reconciliation_id", afterReconciliationId)
        .limit(limit + 1);
    } else if (page !== undefined && page > 1) {
      const startOffset = (page - 1) * limit;
      dataQuery = dataQuery.range(startOffset, startOffset + limit);
    } else {
      dataQuery = dataQuery.limit(limit + 1);
    }

    return Promise.all([countQuery, dataQuery]);
  };

  let [countRes, dataRes] = await runQuery(true);
  if (
    isMissingOptionalSchemaError(countRes.error) ||
    isMissingOptionalSchemaError(dataRes.error)
  ) {
    [countRes, dataRes] = await runQuery(false);
  }

  if (countRes.error) throw mapDatabaseError(countRes.error);
  if (dataRes.error) throw mapDatabaseError(dataRes.error);

  return {
    rows: dataRes.data ?? [],
    total: countRes.count ?? 0,
  };
}
