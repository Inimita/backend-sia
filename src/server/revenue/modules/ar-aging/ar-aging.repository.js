/**
 * Repository Akses Data — Modul Umur Piutang (AR Aging) & Persetujuan Tinjauan (`ar_aging_reviews`)
 * Mengambil seluruh faktur terbuka & pembayaran secara batch (tanpa N+1 query) serta
 * menyediakan fallback penyimpanan in-memory jika tabel `013` belum dimigrasikan pada lingkungan isolasi `010`.
 */

import { minorToNumericString } from "../../core-bridge/money.bridge.js";
import { getSupabaseAdmin } from "../../infra/supabase-admin.js";
import { conflictError, mapDatabaseError } from "../../lib/errors.js";

function getFallbackAgingReviewStore() {
  if (!globalThis.__revenueFallbackArAgingReviews) {
    globalThis.__revenueFallbackArAgingReviews = {
      nextId: 1,
      /** @type {Map<string, Record<string, any>>} */
      rows: new Map(),
    };
  }
  return globalThis.__revenueFallbackArAgingReviews;
}

function isMissingAgingTableError(error) {
  if (!error) return false;
  const code = String(error.code ?? "");
  const msg = String(error.message ?? "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("ar_aging_reviews")
  );
}

/**
 * Mengambil seluruh faktur aktif terbuka beserta customer, `receipt_allocations` dari
 * `cash_receipts` berstatus `VALIDATED`, dan `credit_notes` dalam batch minimal.
 *
 * @param {{ customerId?: string }} [filters]
 */
export async function findOpenInvoicesForAgingBatch({ customerId } = {}) {
  const supabase = getSupabaseAdmin();

  /** @type {string[] | null} */
  let filteredDoIds = null;
  if (customerId) {
    const { data: sos, error: soErr } = await supabase
      .from("sales_orders")
      .select("so_id")
      .eq("customer_id", customerId);
    if (soErr) throw mapDatabaseError(soErr);

    const soIds = (sos ?? []).map((s) => String(s.so_id));
    if (soIds.length === 0) {
      return {
        invoiceRows: [],
        allocRows: [],
        validatedReceiptIdSet: new Set(),
        creditNoteRows: [],
      };
    }

    const { data: dos, error: doErr } = await supabase
      .from("delivery_orders")
      .select("do_id")
      .in("so_id", soIds);
    if (doErr) throw mapDatabaseError(doErr);

    filteredDoIds = (dos ?? []).map((d) => String(d.do_id));
    if (filteredDoIds.length === 0) {
      return {
        invoiceRows: [],
        allocRows: [],
        validatedReceiptIdSet: new Set(),
        creditNoteRows: [],
      };
    }
  }

  let invQuery = supabase
    .from("invoices")
    .select(
      "invoice_id, invoice_number, do_id, invoice_date, due_date, total_amount, invoice_status, delivery_orders(do_id, so_id, sales_orders(so_id, so_number, customer_id, customers(customer_id, customer_code, customer_name)))",
    )
    .in("invoice_status", ["ISSUED", "PARTIALLY_PAID", "OVERDUE"])
    .order("due_date", { ascending: true });

  if (filteredDoIds !== null) {
    invQuery = invQuery.in("do_id", filteredDoIds);
  }

  const { data: invoiceRows, error: invErr } = await invQuery;
  if (invErr) throw mapDatabaseError(invErr);

  const invoices = invoiceRows ?? [];
  if (invoices.length === 0) {
    return {
      invoiceRows: [],
      allocRows: [],
      validatedReceiptIdSet: new Set(),
      creditNoteRows: [],
    };
  }

  const invIds = invoices.map((r) => String(r.invoice_id));
  const [allocRes, cnRes] = await Promise.all([
    supabase
      .from("receipt_allocations")
      .select("allocation_id, invoice_id, receipt_id, applied_amount")
      .in("invoice_id", invIds),
    supabase
      .from("credit_notes")
      .select("cn_id, invoice_id, cn_amount")
      .in("invoice_id", invIds),
  ]);

  if (allocRes.error) throw mapDatabaseError(allocRes.error);
  if (cnRes.error) throw mapDatabaseError(cnRes.error);

  const allocRows = allocRes.data ?? [];
  const receiptIds = [
    ...new Set(allocRows.map((a) => String(a.receipt_id)).filter(Boolean)),
  ];
  const validatedReceiptIdSet = new Set();

  if (receiptIds.length > 0) {
    const crRes = await supabase
      .from("cash_receipts")
      .select("receipt_id, receipt_status")
      .in("receipt_id", receiptIds)
      .eq("receipt_status", "VALIDATED");
    if (crRes.error) throw mapDatabaseError(crRes.error);
    for (const r of crRes.data ?? []) {
      validatedReceiptIdSet.add(String(r.receipt_id));
    }
  }

  return {
    invoiceRows: invoices,
    allocRows,
    validatedReceiptIdSet,
    creditNoteRows: cnRes.data ?? [],
  };
}

/**
 * Menyimpan snapshot Tinjauan Umur Piutang baru dengan status `PENDING_APPROVAL`.
 */
export async function insertArAgingReview({
  reviewNumber,
  asOfDate,
  customerFilterId,
  totalOpenInvoices,
  buckets,
  snapshotPayload,
  notes,
  createdByUserId,
}) {
  const supabase = getSupabaseAdmin();
  const rowPayload = {
    review_number: reviewNumber,
    as_of_date: asOfDate,
    customer_filter_id: customerFilterId ?? null,
    total_open_invoices: totalOpenInvoices,
    bucket_current: minorToNumericString(buckets.current, "current"),
    bucket_1_30: minorToNumericString(buckets.days1To30, "days1To30"),
    bucket_31_60: minorToNumericString(buckets.days31To60, "days31To60"),
    bucket_61_90: minorToNumericString(buckets.days61To90, "days61To90"),
    bucket_over_90: minorToNumericString(buckets.over90, "over90"),
    total_outstanding: minorToNumericString(
      buckets.totalOutstanding,
      "totalOutstanding",
    ),
    snapshot_payload: snapshotPayload,
    review_status: "PENDING_APPROVAL",
    notes: notes ?? null,
    created_by: createdByUserId,
  };

  const { data, error } = await supabase
    .from("ar_aging_reviews")
    .insert(rowPayload)
    .select("*")
    .single();

  if (!error) {
    return data;
  }

  if (!isMissingAgingTableError(error)) {
    throw mapDatabaseError(error);
  }

  // Fallback penyimpanan terisolasi apabila tabel 013 belum tersedia di DB
  const store = getFallbackAgingReviewStore();
  const nowIso = new Date().toISOString();
  const rec = {
    review_id: store.nextId++,
    ...rowPayload,
    reviewed_by: null,
    reviewed_at: null,
    approval_notes: null,
    version: 1,
    created_at: nowIso,
    updated_at: nowIso,
  };
  store.rows.set(String(rec.review_id), rec);
  return structuredClone(rec);
}

/**
 * Mengambil satu baris `ar_aging_reviews` berdasarkan `review_id`.
 * @param {string} reviewId
 */
export async function findArAgingReviewById(reviewId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("ar_aging_reviews")
    .select("*")
    .eq("review_id", reviewId)
    .maybeSingle();

  if (!error) {
    return data ?? null;
  }

  if (!isMissingAgingTableError(error)) {
    throw mapDatabaseError(error);
  }

  const store = getFallbackAgingReviewStore();
  const found = store.rows.get(String(reviewId));
  return found ? structuredClone(found) : null;
}

/**
 * Mengambil daftar `ar_aging_reviews` terpaginasi.
 */
export async function findArAgingReviewsPage({
  status,
  page,
  limit,
  afterReviewId,
}) {
  const supabase = getSupabaseAdmin();

  const applyFilters = (q) => {
    let builder = q;
    if (status) {
      builder = builder.eq("review_status", status);
    }
    return builder;
  };

  const countQuery = applyFilters(
    supabase
      .from("ar_aging_reviews")
      .select("review_id", { count: "exact", head: true }),
  );

  let dataQuery = applyFilters(
    supabase.from("ar_aging_reviews").select("*"),
  ).order("review_id", { ascending: true });

  if (afterReviewId !== null) {
    dataQuery = dataQuery.gt("review_id", afterReviewId).limit(limit + 1);
  } else if (page !== undefined && page > 1) {
    const startOffset = (page - 1) * limit;
    dataQuery = dataQuery.range(startOffset, startOffset + limit);
  } else {
    dataQuery = dataQuery.limit(limit + 1);
  }

  const [countRes, dataRes] = await Promise.all([countQuery, dataQuery]);

  if (
    isMissingAgingTableError(countRes.error) ||
    isMissingAgingTableError(dataRes.error)
  ) {
    const store = getFallbackAgingReviewStore();
    let all = [...store.rows.values()];
    if (status) {
      all = all.filter((r) => r.review_status === status);
    }
    const total = all.length;
    if (afterReviewId !== null) {
      all = all
        .filter((r) => BigInt(r.review_id) > BigInt(afterReviewId))
        .slice(0, limit + 1);
    } else if (page !== undefined && page > 1) {
      const startOffset = (page - 1) * limit;
      all = all.slice(startOffset, startOffset + limit + 1);
    } else {
      all = all.slice(0, limit + 1);
    }
    return { rows: all.map((r) => structuredClone(r)), total };
  }

  if (countRes.error) throw mapDatabaseError(countRes.error);
  if (dataRes.error) throw mapDatabaseError(dataRes.error);

  return {
    rows: dataRes.data ?? [],
    total: countRes.count ?? 0,
  };
}

/**
 * Memperbarui keputusan persetujuan (`APPROVED` / `REJECTED`) pada `ar_aging_reviews`
 * dengan penguncian optimistik `version` & pengaman status `PENDING_APPROVAL`.
 */
export async function updateArAgingReviewDecision({
  reviewId,
  currentVersion,
  decision,
  reviewedByUserId,
  reviewedAtIso,
  approvalNotes,
}) {
  const supabase = getSupabaseAdmin();

  const { data, error } = await supabase
    .from("ar_aging_reviews")
    .update({
      review_status: decision,
      reviewed_by: reviewedByUserId,
      reviewed_at: reviewedAtIso,
      approval_notes: approvalNotes ?? null,
      version: currentVersion + 1,
    })
    .eq("review_id", reviewId)
    .eq("review_status", "PENDING_APPROVAL")
    .eq("version", currentVersion)
    .select("*")
    .maybeSingle();

  if (!error) {
    if (!data) {
      throw conflictError(
        "Tinjauan umur piutang telah berubah versi atau sudah diputuskan oleh pengguna lain.",
        "VERSION_CONFLICT",
      );
    }
    return data;
  }

  if (!isMissingAgingTableError(error)) {
    throw mapDatabaseError(error);
  }

  const store = getFallbackAgingReviewStore();
  const existing = store.rows.get(String(reviewId));
  if (
    !existing ||
    existing.review_status !== "PENDING_APPROVAL" ||
    existing.version !== currentVersion
  ) {
    throw conflictError(
      "Tinjauan umur piutang telah berubah versi atau sudah diputuskan oleh pengguna lain.",
      "VERSION_CONFLICT",
    );
  }

  const updated = {
    ...existing,
    review_status: decision,
    reviewed_by: reviewedByUserId,
    reviewed_at: reviewedAtIso,
    approval_notes: approvalNotes ?? null,
    version: currentVersion + 1,
    updated_at: reviewedAtIso,
  };
  store.rows.set(String(reviewId), updated);
  return structuredClone(updated);
}
