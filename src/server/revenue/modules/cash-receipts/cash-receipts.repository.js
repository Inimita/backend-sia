/**
 * Repository Akses Data & Transaksi Atomik — Modul Penerimaan Kas (`cash_receipts`)
 * Mendukung RPC PL/pgSQL atomik (`013_cash_receipts_reconciliations_ar_aging.sql`)
 * dengan fallback kompensasi penuh ke skema dasar `010_revenue_tables.sql`.
 */

import {
  minorToNumericString,
  numericStringToMinorBigInt,
} from "../../core-bridge/money.bridge.js";
import { getSupabaseAdmin } from "../../infra/supabase-admin.js";
import {
  badRequestError,
  conflictError,
  mapDatabaseError,
  notFoundError,
} from "../../lib/errors.js";

const CASH_RECEIPT_RELATIONAL_SELECT = [
  "*",
  "customers(customer_id, customer_code, customer_name)",
  "receipt_allocations(allocation_id, receipt_id, invoice_id, applied_amount, created_at, invoices(invoice_id, invoice_number, total_amount, invoice_status, due_date))",
].join(", ");

function getReceiptMetaOverlayStore() {
  if (!globalThis.__revenueCashReceiptMetaOverlay) {
    globalThis.__revenueCashReceiptMetaOverlay = new Map();
  }
  return globalThis.__revenueCashReceiptMetaOverlay;
}

export function saveCashReceiptMetaOverlay(receiptId, patch) {
  const store = getReceiptMetaOverlayStore();
  const key = String(receiptId);
  const prev = store.get(key) ?? {};
  store.set(key, { ...prev, ...patch });
}

export function getCashReceiptMetaOverlay(receiptId) {
  return getReceiptMetaOverlayStore().get(String(receiptId)) ?? null;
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

function isMissingOptionalColumnError(error) {
  if (!error) return false;
  const code = String(error.code ?? "");
  const msg = String(error.message ?? "").toLowerCase();
  return (
    code === "42703" ||
    code === "PGRST204" ||
    msg.includes("bank_reference_number") ||
    msg.includes("reconciliation_status")
  );
}

function mapCashReceiptRpcError(rpcError) {
  const code = String(rpcError?.code ?? "");
  const msg = String(rpcError?.message ?? "");

  if (code === "P0002") {
    if (msg.includes("INVOICE_NOT_FOUND")) {
      return notFoundError(
        `Invoice tidak ditemukan (${msg}).`,
        "INVOICE_NOT_FOUND",
      );
    }
    return notFoundError("Customer tidak ditemukan.", "CUSTOMER_NOT_FOUND");
  }

  if (code === "P0003") {
    return conflictError(
      `Status Invoice tidak mengizinkan penerimaan pembayaran (${msg}).`,
      "INVALID_INVOICE_STATUS",
    );
  }

  if (code === "P0004") {
    return badRequestError(
      `Total alokasi pembayaran tidak valid (${msg}).`,
      "INVALID_ALLOCATION_SUM",
    );
  }

  if (code === "P0006") {
    return conflictError(
      `Nomor referensi bank sudah terdaftar pada penerimaan kas lain (${msg}).`,
      "DUPLICATE_BANK_REFERENCE",
    );
  }

  if (code === "P0007") {
    return badRequestError(
      `Invoice bukan milik pelanggan yang dipilih (${msg}).`,
      "INVOICE_CUSTOMER_MISMATCH",
    );
  }

  if (code === "P0008") {
    return badRequestError(
      `Nominal alokasi melebihi sisa saldo tagihan Invoice (${msg}).`,
      "OVERPAYMENT_NOT_ALLOWED",
    );
  }

  return mapDatabaseError(rpcError);
}

/**
 * Mengambil seluruh data referensi untuk validasi pra-eksekusi Penerimaan Kas secara batch:
 * - Customer
 * - Cek duplikasi `bankReferenceNumber`
 * - Seluruh `invoices` pada `allocations` beserta customer induknya & riwayat alokasi/credit notes
 *
 * @param {{ customerId: number, invoiceIds: number[], bankReferenceNumber: string | null }} params
 */
export async function findCashReceiptValidationContext({
  customerId,
  invoiceIds,
  bankReferenceNumber,
}) {
  const supabase = getSupabaseAdmin();
  const custIdStr = String(customerId);
  const invIdStrs = invoiceIds.map(String);

  const [customerRes, invoicesRes, priorAllocsRes, creditNotesRes] =
    await Promise.all([
      supabase
        .from("customers")
        .select("customer_id, customer_code, customer_name, customer_status")
        .eq("customer_id", custIdStr)
        .maybeSingle(),
      supabase
        .from("invoices")
        .select(
          "invoice_id, invoice_number, do_id, so_id, total_amount, invoice_status, due_date, version, delivery_orders(do_id, so_id, sales_orders(so_id, customer_id))",
        )
        .in("invoice_id", invIdStrs),
      supabase
        .from("receipt_allocations")
        .select("allocation_id, invoice_id, receipt_id, applied_amount")
        .in("invoice_id", invIdStrs),
      supabase
        .from("credit_notes")
        .select("cn_id, invoice_id, cn_amount")
        .in("invoice_id", invIdStrs),
    ]);

  if (customerRes.error) throw mapDatabaseError(customerRes.error);
  if (invoicesRes.error) throw mapDatabaseError(invoicesRes.error);
  if (priorAllocsRes.error) throw mapDatabaseError(priorAllocsRes.error);
  if (creditNotesRes.error) throw mapDatabaseError(creditNotesRes.error);

  if (!customerRes.data) {
    return null;
  }

  // Cek duplikasi bankReferenceNumber (baik lewat kolom 013 bank_reference_number maupun fallback proof_reference)
  let duplicateBankRefReceipt = null;
  if (bankReferenceNumber) {
    const bankRefRes = await supabase
      .from("cash_receipts")
      .select("receipt_id, receipt_number, receipt_status")
      .eq("bank_reference_number", bankReferenceNumber)
      .neq("receipt_status", "CANCELLED")
      .limit(1);

    if (!bankRefRes.error) {
      duplicateBankRefReceipt = (bankRefRes.data ?? [])[0] ?? null;
    } else if (isMissingOptionalColumnError(bankRefRes.error)) {
      const fallbackRefRes = await supabase
        .from("cash_receipts")
        .select("receipt_id, receipt_number, receipt_status")
        .eq("proof_reference", bankReferenceNumber)
        .neq("receipt_status", "CANCELLED")
        .limit(1);
      if (fallbackRefRes.error) throw mapDatabaseError(fallbackRefRes.error);
      duplicateBankRefReceipt = (fallbackRefRes.data ?? [])[0] ?? null;
    } else {
      throw mapDatabaseError(bankRefRes.error);
    }
  }

  // Filter hanya alokasi dari cash_receipts berstatus VALIDATED
  const allocRows = priorAllocsRes.data ?? [];
  const receiptIds = [
    ...new Set(allocRows.map((a) => String(a.receipt_id)).filter(Boolean)),
  ];
  const validatedReceiptsSet = new Set();

  if (receiptIds.length > 0) {
    const crRes = await supabase
      .from("cash_receipts")
      .select("receipt_id, receipt_status")
      .in("receipt_id", receiptIds)
      .eq("receipt_status", "VALIDATED");
    if (crRes.error) throw mapDatabaseError(crRes.error);
    for (const r of crRes.data ?? []) {
      validatedReceiptsSet.add(String(r.receipt_id));
    }
  }

  /** @type {Map<string, bigint>} */
  const paidByInvoiceBig = new Map();
  /** @type {Map<string, number>} */
  const installmentCountByInvoice = new Map();
  const seenAllocKeys = new Set();
  for (const alloc of allocRows) {
    const key =
      alloc.allocation_id !== undefined && alloc.allocation_id !== null
        ? String(alloc.allocation_id)
        : `${alloc.receipt_id}:${alloc.invoice_id}`;
    if (seenAllocKeys.has(key)) continue;
    seenAllocKeys.add(key);

    if (!validatedReceiptsSet.has(String(alloc.receipt_id))) continue;
    const invKey = String(alloc.invoice_id);
    paidByInvoiceBig.set(
      invKey,
      (paidByInvoiceBig.get(invKey) ?? 0n) +
        numericStringToMinorBigInt(alloc.applied_amount, "appliedAmount"),
    );
    installmentCountByInvoice.set(
      invKey,
      (installmentCountByInvoice.get(invKey) ?? 0) + 1,
    );
  }

  /** @type {Map<string, bigint>} */
  const creditedByInvoiceBig = new Map();
  const seenCnKeys = new Set();
  for (const cn of creditNotesRes.data ?? []) {
    if (cn.cn_id !== undefined && cn.cn_id !== null) {
      const ck = String(cn.cn_id);
      if (seenCnKeys.has(ck)) continue;
      seenCnKeys.add(ck);
    }
    const invKey = String(cn.invoice_id);
    creditedByInvoiceBig.set(
      invKey,
      (creditedByInvoiceBig.get(invKey) ?? 0n) +
        numericStringToMinorBigInt(cn.cn_amount, "cnAmount"),
    );
  }

  return {
    customerRow: customerRes.data,
    invoiceRows: invoicesRes.data ?? [],
    paidByInvoiceBig,
    installmentCountByInvoice,
    creditedByInvoiceBig,
    duplicateBankRefReceipt,
  };
}

/**
 * Mengeksekusi pencatatan `cash_receipts`, `receipt_allocations`, pembaruan `invoices.invoice_status`,
 * dan pencatatan `ar_ledgers` (`PAYMENT`) dalam satu transaksi atomik.
 */
export async function createCashReceiptAtomicTx({
  customerId,
  customerName,
  receiptNumber,
  receiptDate,
  receivedAtIso,
  paymentMethod,
  bankAccountRef,
  bankReferenceNumber,
  totalAmountMinor,
  notes,
  actorUserId,
  allocationPlans,
}) {
  const supabase = getSupabaseAdmin();
  const totalAmountNum = minorToNumericString(totalAmountMinor, "totalAmount");

  const rpcPayload = {
    p_customer_id: Number(customerId),
    p_receipt_number: receiptNumber,
    p_receipt_date: receiptDate,
    p_received_at: receivedAtIso,
    p_payment_method: paymentMethod,
    p_bank_account_ref: bankAccountRef ?? null,
    p_bank_reference_number: bankReferenceNumber ?? null,
    p_total_amount: totalAmountNum,
    p_notes: notes ?? null,
    p_actor_id: actorUserId,
    p_allocations: allocationPlans.map((plan) => ({
      invoice_id: plan.invoiceId,
      amount: minorToNumericString(plan.allocatedAmountMinor, "amount"),
    })),
  };

  const rpcRes = await supabase.rpc("rev_create_cash_receipt_tx", rpcPayload);

  if (!rpcRes.error) {
    const receiptId = Number(rpcRes.data?.receipt_id);
    saveCashReceiptMetaOverlay(receiptId, {
      customerName,
      receivedAt: receivedAtIso,
      bankAccountRef: bankAccountRef ?? null,
      bankReferenceNumber: bankReferenceNumber ?? null,
      reconciliationStatus: "UNRECONCILED",
      notes: notes ?? null,
    });
    return { receiptId };
  }

  if (!isMissingRpcFunctionError(rpcRes.error)) {
    throw mapCashReceiptRpcError(rpcRes.error);
  }

  // Fallback kompatibel skema dasar 010_revenue_tables.sql dengan kompensasi rollback penuh
  const { data: createdReceipt, error: receiptErr } = await supabase
    .from("cash_receipts")
    .insert({
      receipt_number: receiptNumber,
      customer_id: Number(customerId),
      receipt_date: receiptDate,
      amount_received: totalAmountNum,
      payment_method: paymentMethod,
      proof_reference: bankReferenceNumber ?? bankAccountRef ?? null,
      receipt_status: "VALIDATED",
      input_by: actorUserId,
    })
    .select("receipt_id")
    .single();

  if (receiptErr) throw mapDatabaseError(receiptErr);
  const createdReceiptId = createdReceipt.receipt_id;
  /** @type {Array<{ invoiceId: number, prevStatus: string, prevVersion: number }>} */
  const updatedInvoiceSnapshots = [];
  /** @type {number[]} */
  const insertedArLedgerIds = [];

  try {
    const allocRows = allocationPlans.map((plan) => ({
      receipt_id: createdReceiptId,
      invoice_id: plan.invoiceId,
      applied_amount: minorToNumericString(plan.allocatedAmountMinor, "amount"),
    }));

    const { error: allocErr } = await supabase
      .from("receipt_allocations")
      .insert(allocRows);
    if (allocErr) throw mapDatabaseError(allocErr);

    const { data: prevArRows, error: prevArErr } = await supabase
      .from("ar_ledgers")
      .select("debit, credit")
      .eq("customer_id", String(customerId));
    if (prevArErr) throw mapDatabaseError(prevArErr);

    let runningArBig = 0n;
    for (const row of prevArRows ?? []) {
      runningArBig +=
        numericStringToMinorBigInt(row.debit, "debit") -
        numericStringToMinorBigInt(row.credit, "credit");
    }

    for (const plan of allocationPlans) {
      const { error: invUpdErr } = await supabase
        .from("invoices")
        .update({
          invoice_status: plan.nextDbStatus,
          version: plan.prevVersion + 1,
        })
        .eq("invoice_id", String(plan.invoiceId));
      if (invUpdErr) throw mapDatabaseError(invUpdErr);

      updatedInvoiceSnapshots.push({
        invoiceId: plan.invoiceId,
        prevStatus: plan.prevDbStatus,
        prevVersion: plan.prevVersion,
      });

      runningArBig -= BigInt(plan.allocatedAmountMinor);
      const { data: arRow, error: arErr } = await supabase
        .from("ar_ledgers")
        .insert({
          customer_id: Number(customerId),
          invoice_id: plan.invoiceId,
          transaction_type: "PAYMENT",
          transaction_date: receiptDate,
          debit: "0.00",
          credit: minorToNumericString(plan.allocatedAmountMinor, "credit"),
          balance: minorToNumericString(runningArBig, "balance"),
        })
        .select("ar_ledger_id")
        .single();
      if (arErr) throw mapDatabaseError(arErr);
      if (arRow?.ar_ledger_id !== undefined) {
        insertedArLedgerIds.push(Number(arRow.ar_ledger_id));
      }
    }

    saveCashReceiptMetaOverlay(createdReceiptId, {
      customerName,
      receivedAt: receivedAtIso,
      bankAccountRef: bankAccountRef ?? null,
      bankReferenceNumber: bankReferenceNumber ?? null,
      reconciliationStatus: "UNRECONCILED",
      notes: notes ?? null,
    });

    return { receiptId: Number(createdReceiptId) };
  } catch (fallbackErr) {
    for (const snap of updatedInvoiceSnapshots) {
      await supabase
        .from("invoices")
        .update({
          invoice_status: snap.prevStatus,
          version: snap.prevVersion,
        })
        .eq("invoice_id", String(snap.invoiceId));
    }
    if (insertedArLedgerIds.length > 0) {
      await supabase
        .from("ar_ledgers")
        .delete()
        .in("ar_ledger_id", insertedArLedgerIds.map(String));
    }
    await supabase
      .from("receipt_allocations")
      .delete()
      .eq("receipt_id", createdReceiptId);
    await supabase
      .from("cash_receipts")
      .delete()
      .eq("receipt_id", createdReceiptId);
    throw fallbackErr;
  }
}

/**
 * Mengambil satu baris Cash Receipt lengkap beserta customer & `receipt_allocations`.
 * @param {string} receiptId
 */
export async function findCashReceiptById(receiptId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("cash_receipts")
    .select(CASH_RECEIPT_RELATIONAL_SELECT)
    .eq("receipt_id", receiptId)
    .maybeSingle();

  if (error) throw mapDatabaseError(error);
  return data ?? null;
}

/**
 * Mengambil halaman daftar Cash Receipts terfilter (`customerId`, `invoiceId`,
 * `reconciliationStatus`, `fromDate`, `toDate`, `page`, `limit`, `cursor`).
 */
export async function findCashReceiptsPage({
  customerId,
  invoiceId,
  reconciliationStatus,
  fromDate,
  toDate,
  page,
  limit,
  afterReceiptId,
}) {
  const supabase = getSupabaseAdmin();

  /** @type {string[] | null} */
  let filteredReceiptIdsByInvoice = null;
  if (invoiceId) {
    const { data: allocs, error: allocErr } = await supabase
      .from("receipt_allocations")
      .select("receipt_id")
      .eq("invoice_id", invoiceId);
    if (allocErr) throw mapDatabaseError(allocErr);

    filteredReceiptIdsByInvoice = [
      ...new Set((allocs ?? []).map((a) => String(a.receipt_id))),
    ];
    if (filteredReceiptIdsByInvoice.length === 0) {
      return { rows: [], total: 0 };
    }
  }

  const executeQuery = async (useReconCol) => {
    const applyFilters = (q) => {
      let builder = q;
      if (customerId) {
        builder = builder.eq("customer_id", customerId);
      }
      if (filteredReceiptIdsByInvoice !== null) {
        builder = builder.in("receipt_id", filteredReceiptIdsByInvoice);
      }
      if (reconciliationStatus && useReconCol) {
        builder = builder.eq("reconciliation_status", reconciliationStatus);
      }
      if (fromDate) {
        builder = builder.gte("receipt_date", fromDate);
      }
      if (toDate) {
        builder = builder.lte("receipt_date", toDate);
      }
      return builder;
    };

    const countQuery = applyFilters(
      supabase
        .from("cash_receipts")
        .select("receipt_id", { count: "exact", head: true }),
    );

    let dataQuery = applyFilters(
      supabase.from("cash_receipts").select(CASH_RECEIPT_RELATIONAL_SELECT),
    ).order("receipt_id", { ascending: true });

    if (afterReceiptId !== null) {
      dataQuery = dataQuery.gt("receipt_id", afterReceiptId).limit(limit + 1);
    } else if (page !== undefined && page > 1) {
      const startOffset = (page - 1) * limit;
      dataQuery = dataQuery.range(startOffset, startOffset + limit);
    } else {
      dataQuery = dataQuery.limit(limit + 1);
    }

    return Promise.all([countQuery, dataQuery]);
  };

  let [countRes, dataRes] = await executeQuery(true);
  if (
    reconciliationStatus &&
    (isMissingOptionalColumnError(countRes.error) ||
      isMissingOptionalColumnError(dataRes.error))
  ) {
    [countRes, dataRes] = await executeQuery(false);
    if (countRes.error) throw mapDatabaseError(countRes.error);
    if (dataRes.error) throw mapDatabaseError(dataRes.error);

    const filteredFallback = (dataRes.data ?? []).filter((row) => {
      const overlay = getCashReceiptMetaOverlay(row.receipt_id);
      const eff =
        overlay?.reconciliationStatus ??
        (row.statement_id ? "RECONCILED" : "UNRECONCILED");
      return eff === reconciliationStatus;
    });
    return {
      rows: filteredFallback,
      total: filteredFallback.length,
    };
  }

  if (countRes.error) throw mapDatabaseError(countRes.error);
  if (dataRes.error) throw mapDatabaseError(dataRes.error);

  return {
    rows: dataRes.data ?? [],
    total: countRes.count ?? 0,
  };
}
