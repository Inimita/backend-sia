/**
 * Repository Akses Data `sales_orders` & Sub-Tabel Terkait via Supabase Admin Client
 */

import { getSupabaseAdmin } from "../../infra/supabase-admin.js";
import { mapDatabaseError } from "../../lib/errors.js";
import { computeSingleCustomerExposure } from "../customers/credit-exposure.js";

const SO_HEADER_COLUMNS = "*";

// Daftar SO ikut membawa baris barang & hasil cek stok supaya UI dapat menentukan
// tahap berikutnya (cek stok / siap kirim) dan menampilkan produk tanpa memuat detail.
const SO_LIST_SELECT = [
  SO_HEADER_COLUMNS,
  "customers(customer_id, customer_code, customer_name)",
  "sales_order_details(so_detail_id, so_id, product_id, quantity, unit_price, line_total)",
  "stock_checks(check_id, so_id, product_id, qty_system, qty_physical, qty_difference, availability_result, checked_by, check_datetime)",
].join(", ");

function getSoMetaOverlayStore() {
  if (!globalThis.__revenueSalesOrderMetaOverlay) {
    globalThis.__revenueSalesOrderMetaOverlay = new Map();
  }
  return globalThis.__revenueSalesOrderMetaOverlay;
}

export function saveSalesOrderMetaOverlay(soId, patch) {
  const store = getSoMetaOverlayStore();
  const key = String(soId);
  const prev = store.get(key) ?? {};
  store.set(key, { ...prev, ...patch });
}

export function getSalesOrderMetaOverlay(soId) {
  return getSoMetaOverlayStore().get(String(soId)) ?? null;
}

function isMissingSoOptionalColumnError(error) {
  if (!error) return false;
  const code = String(error.code ?? "");
  const msg = String(error.message ?? "").toLowerCase();
  return (
    code === "42703" ||
    code === "PGRST204" ||
    msg.includes("warehouse_name") ||
    msg.includes("payment_method")
  );
}

const SO_DETAIL_COLUMNS = [
  "so_detail_id",
  "so_id",
  "product_id",
  "quantity",
  "unit_price",
  "line_total",
].join(", ");

const DISCOUNT_AUTH_COLUMNS = [
  "auth_id",
  "so_id",
  "requested_discount",
  "business_reason",
  "authorized_by",
  "authorized_at",
  "auth_status",
  "version",
].join(", ");

const STOCK_CHECK_COLUMNS = [
  "check_id",
  "so_id",
  "product_id",
  "qty_system",
  "qty_physical",
  "qty_difference",
  "availability_result",
  "checked_by",
  "check_datetime",
].join(", ");

const CREDIT_APPROVAL_COLUMNS = [
  "approval_id",
  "so_id",
  "credit_exposure",
  "remaining_limit",
  "decision",
  "reviewed_by",
  "review_datetime",
  "notes",
  "version",
].join(", ");

function sanitizeSearchKeyword(rawSearch) {
  if (!rawSearch) return "";
  return rawSearch.replace(/[,%()]/g, " ").trim();
}

function applySalesOrderListFilters(queryBuilder, filters) {
  let q = queryBuilder;

  if (filters.status) {
    q = q.eq("order_status", filters.status);
  }
  if (filters.creditStatus) {
    q = q.eq("credit_status", filters.creditStatus);
  }
  if (filters.customerId) {
    q = q.eq("customer_id", filters.customerId);
  }
  if (filters.dateFrom) {
    q = q.gte("so_date", filters.dateFrom);
  }
  if (filters.dateTo) {
    q = q.lte("so_date", filters.dateTo);
  }

  const keyword = sanitizeSearchKeyword(filters.search);
  if (keyword) {
    q = q.or(
      `so_number.ilike.%${keyword}%,customer_po_number.ilike.%${keyword}%`,
    );
  }

  return q;
}

/**
 * Mengambil halaman daftar Sales Orders beserta total eksak yang konsisten.
 * Join tabel `customers` dilakukan dalam 1 query PostgREST (tanpa N+1).
 */
export async function findSalesOrdersPage({
  search,
  status,
  creditStatus,
  customerId,
  dateFrom,
  dateTo,
  limit,
  afterSoId,
}) {
  const supabase = getSupabaseAdmin();
  const filters = { search, status, creditStatus, customerId, dateFrom, dateTo };

  const countQuery = applySalesOrderListFilters(
    supabase.from("sales_orders").select("so_id", { count: "exact", head: true }),
    filters,
  );

  let dataQuery = applySalesOrderListFilters(
    supabase.from("sales_orders").select(SO_LIST_SELECT),
    filters,
  )
    .order("so_id", { ascending: true })
    .limit(limit + 1);

  if (afterSoId !== null) {
    dataQuery = dataQuery.gt("so_id", afterSoId);
  }

  const [countResult, dataResult] = await Promise.all([countQuery, dataQuery]);

  if (countResult.error) throw mapDatabaseError(countResult.error);
  if (dataResult.error) throw mapDatabaseError(dataResult.error);

  return {
    rows: dataResult.data ?? [],
    total: countResult.count ?? 0,
  };
}

/**
 * Mengambil keseluruhan agregat Sales Order berdasarkan `so_id` (validated positive BIGINT string).
 * @param {string} soId
 */
export async function findSalesOrderAggregateById(soId) {
  const supabase = getSupabaseAdmin();

  const { data: headerRow, error: headerError } = await supabase
    .from("sales_orders")
    .select(SO_HEADER_COLUMNS)
    .eq("so_id", soId)
    .maybeSingle();

  if (headerError) throw mapDatabaseError(headerError);
  if (!headerRow) return null;

  const [
    customerResult,
    itemsResult,
    discountAuthResult,
    stockChecksResult,
    creditApprovalResult,
  ] = await Promise.all([
    supabase
      .from("customers")
      .select(
        "customer_id, customer_code, customer_name, customer_status, credit_limit, payment_term_days",
      )
      .eq("customer_id", headerRow.customer_id)
      .maybeSingle(),
    supabase
      .from("sales_order_details")
      .select(SO_DETAIL_COLUMNS)
      .eq("so_id", soId)
      .order("so_detail_id", { ascending: true }),
    supabase
      .from("discount_authorizations")
      .select(DISCOUNT_AUTH_COLUMNS)
      .eq("so_id", soId)
      .maybeSingle(),
    supabase
      .from("stock_checks")
      .select(STOCK_CHECK_COLUMNS)
      .eq("so_id", soId)
      .order("check_id", { ascending: true }),
    supabase
      .from("credit_approvals")
      .select(CREDIT_APPROVAL_COLUMNS)
      .eq("so_id", soId)
      .maybeSingle(),
  ]);

  if (customerResult.error) throw mapDatabaseError(customerResult.error);
  if (itemsResult.error) throw mapDatabaseError(itemsResult.error);
  if (discountAuthResult.error) throw mapDatabaseError(discountAuthResult.error);
  if (stockChecksResult.error) throw mapDatabaseError(stockChecksResult.error);
  if (creditApprovalResult.error) throw mapDatabaseError(creditApprovalResult.error);

  return {
    headerRow,
    customerRow: customerResult.data ?? null,
    itemRows: itemsResult.data ?? [],
    discountAuthRow: discountAuthResult.data ?? null,
    stockCheckRows: stockChecksResult.data ?? [],
    creditApprovalRow: creditApprovalResult.data ?? null,
  };
}

/**
 * Mengambil data customer untuk validasi pembuatan SO & pemeriksaan limit kredit.
 * @param {number | string} customerId
 */
export async function findCustomerForOrder(customerId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("customers")
    .select(
      "customer_id, customer_code, customer_name, customer_status, credit_limit, payment_term_days",
    )
    .eq("customer_id", String(customerId))
    .maybeSingle();

  if (error) throw mapDatabaseError(error);
  return data ?? null;
}

/**
 * Delegasi ke kalkulator bersama `credit-exposure.js` agar rumus identik 100% dengan `customers`.
 * @param {number | string} customerId
 */
export async function computeCustomerPriorExposure(customerId) {
  return computeSingleCustomerExposure(customerId);
}

/**
 * Menyimpan baris header `public.sales_orders` (dengan fallback otomatis bila migrasi kolom opsional belum dijalankan).
 */
export async function insertSalesOrderHeaderRow(insertRow) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("sales_orders")
    .insert(insertRow)
    .select(SO_HEADER_COLUMNS)
    .single();

  if (!error) {
    saveSalesOrderMetaOverlay(data.so_id, {
      warehouseName: insertRow.warehouse_name ?? null,
      paymentMethod: insertRow.payment_method ?? "KREDIT",
    });
    return data;
  }

  if (isMissingSoOptionalColumnError(error)) {
    const fallbackRow = { ...insertRow };
    delete fallbackRow.warehouse_name;
    delete fallbackRow.payment_method;

    const retry = await supabase
      .from("sales_orders")
      .insert(fallbackRow)
      .select(SO_HEADER_COLUMNS)
      .single();

    if (retry.error) throw mapDatabaseError(retry.error);
    saveSalesOrderMetaOverlay(retry.data.so_id, {
      warehouseName: insertRow.warehouse_name ?? null,
      paymentMethod: insertRow.payment_method ?? "KREDIT",
    });
    return {
      ...retry.data,
      warehouse_name: insertRow.warehouse_name ?? null,
      payment_method: insertRow.payment_method ?? "KREDIT",
    };
  }

  throw mapDatabaseError(error);
}

/**
 * Menyimpan daftar item `public.sales_order_details`.
 */
export async function insertSalesOrderItemRows(insertRows) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("sales_order_details")
    .insert(insertRows)
    .select(SO_DETAIL_COLUMNS);

  if (error) throw mapDatabaseError(error);
  return data ?? [];
}

/**
 * Menyimpan hasil pengecekan stok ke `public.stock_checks`.
 */
export async function insertStockCheckRows(insertRows) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("stock_checks")
    .insert(insertRows)
    .select(STOCK_CHECK_COLUMNS);

  if (error) throw mapDatabaseError(error);
  return data ?? [];
}

/**
 * Menyimpan pengajuan otorisasi diskon ke `public.discount_authorizations`.
 */
export async function insertDiscountAuthorizationRow(insertRow) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("discount_authorizations")
    .insert(insertRow)
    .select(DISCOUNT_AUTH_COLUMNS)
    .single();

  if (error) throw mapDatabaseError(error);
  return data;
}

/**
 * Menyimpan pengajuan persetujuan kredit ke `public.credit_approvals`.
 */
export async function insertCreditApprovalRow(insertRow) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("credit_approvals")
    .insert(insertRow)
    .select(CREDIT_APPROVAL_COLUMNS)
    .single();

  if (error) throw mapDatabaseError(error);
  return data;
}

/**
 * Kompensasi aman tanpa hard DELETE apabila penulisan child table gagal di tengah pembuatan SO.
 * @param {number | string} soId
 */
export async function markSalesOrderCancelledOnFailure(soId) {
  try {
    const supabase = getSupabaseAdmin();
    await supabase
      .from("sales_orders")
      .update({ order_status: "CANCELLED" })
      .eq("so_id", String(soId));
  } catch {
    // Abaikan error sekunder agar error utama tetap diteruskan ke pemanggil
  }
}

/**
 * Update atomik header `public.sales_orders` dengan optimistic locking `expectedVersion`.
 * @param {string} soId
 * @param {number} expectedVersion
 * @param {Record<string, any>} patch
 */
export async function updateSalesOrderHeaderWithVersion(
  soId,
  expectedVersion,
  patch,
) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("sales_orders")
    .update({
      ...patch,
      version: expectedVersion + 1,
    })
    .eq("so_id", soId)
    .eq("version", expectedVersion)
    .select(SO_HEADER_COLUMNS)
    .maybeSingle();

  if (error) throw mapDatabaseError(error);
  return data ?? null;
}

/**
 * Update keputusan pada `public.discount_authorizations` yang masih berstatus `PENDING`.
 */
export async function updateDiscountAuthorizationDecisionRow({
  soId,
  currentVersion,
  decision,
  authorizedBy,
  authorizedAt,
}) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("discount_authorizations")
    .update({
      auth_status: decision,
      authorized_by: authorizedBy,
      authorized_at: authorizedAt,
      version: currentVersion + 1,
    })
    .eq("so_id", soId)
    .eq("auth_status", "PENDING")
    .eq("version", currentVersion)
    .select(DISCOUNT_AUTH_COLUMNS)
    .maybeSingle();

  if (error) throw mapDatabaseError(error);
  return data ?? null;
}

/**
 * Update keputusan pada `public.credit_approvals` yang masih berstatus `PENDING`.
 */
export async function updateCreditApprovalDecisionRow({
  soId,
  currentVersion,
  decision,
  reviewedBy,
  reviewDatetime,
  notes,
}) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("credit_approvals")
    .update({
      decision,
      reviewed_by: reviewedBy,
      review_datetime: reviewDatetime,
      notes: notes ?? null,
      version: currentVersion + 1,
    })
    .eq("so_id", soId)
    .eq("decision", "PENDING")
    .eq("version", currentVersion)
    .select(CREDIT_APPROVAL_COLUMNS)
    .maybeSingle();

  if (error) throw mapDatabaseError(error);
  return data ?? null;
}
