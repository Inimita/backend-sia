/**
 * Repository Akses Data `sales_orders` & Sub-Tabel Terkait via Supabase Admin Client
 */

import {
  fromMinorBigIntToSafeInt,
  numericStringToMinorBigInt,
} from "../../core-bridge/money.bridge.js";
import { getSupabaseAdmin } from "../../infra/supabase-admin.js";
import { mapDatabaseError } from "../../lib/errors.js";

const SO_HEADER_COLUMNS = [
  "so_id",
  "so_number",
  "customer_id",
  "created_by",
  "so_date",
  "order_channel",
  "customer_po_number",
  "subtotal",
  "discount_amount",
  "total_amount",
  "order_status",
  "credit_status",
  "version",
  "created_at",
  "updated_at",
].join(", ");

const SO_LIST_SELECT = `${SO_HEADER_COLUMNS}, customers(customer_id, customer_code, customer_name)`;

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

const RELEASED_SO_STATUSES = new Set([
  "CONFIRMED",
  "PROCESSING",
  "PARTIALLY_DELIVERED",
  "DELIVERED",
]);

const OPEN_AR_INVOICE_STATUSES = new Set([
  "ISSUED",
  "PARTIALLY_PAID",
  "OVERDUE",
]);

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
 * Menghitung Prior Credit Exposure customer sebelum SO baru ditambahkan sesuai kontrak:
 * `Exposure = max(0, Outstanding AR Invoices + Unbilled Released SO - Unallocated Validated Receipts)`
 * Seluruh aritmetika dijalankan murni menggunakan BigInt (tanpa floating-point).
 *
 * @param {number | string} customerId
 * @returns {Promise<{
 *   outstandingArMinor: number,
 *   unbilledReleasedSoMinor: number,
 *   unallocatedReceiptsMinor: number,
 *   priorExposureMinor: number
 * }>}
 */
export async function computeCustomerPriorExposure(customerId) {
  const supabase = getSupabaseAdmin();
  const customerIdStr = String(customerId);

  const [soResult, validatedReceiptsResult] = await Promise.all([
    supabase
      .from("sales_orders")
      .select("so_id, total_amount, order_status")
      .eq("customer_id", customerIdStr)
      .neq("order_status", "CANCELLED"),
    supabase
      .from("cash_receipts")
      .select("receipt_id, amount_received")
      .eq("customer_id", customerIdStr)
      .eq("receipt_status", "VALIDATED"),
  ]);

  if (soResult.error) throw mapDatabaseError(soResult.error);
  if (validatedReceiptsResult.error) {
    throw mapDatabaseError(validatedReceiptsResult.error);
  }

  const customerSos = soResult.data ?? [];
  const validatedReceipts = validatedReceiptsResult.data ?? [];

  const soIds = customerSos.map((row) => row.so_id);
  const validatedReceiptIdSet = new Set(
    validatedReceipts.map((row) => String(row.receipt_id)),
  );
  const validatedReceiptIds = validatedReceipts.map((row) => row.receipt_id);

  /** @type {Array<{ do_id: any, so_id: any }>} */
  let deliveryOrders = [];
  if (soIds.length > 0) {
    const doResult = await supabase
      .from("delivery_orders")
      .select("do_id, so_id")
      .in("so_id", soIds)
      .neq("delivery_status", "CANCELLED");

    if (doResult.error) throw mapDatabaseError(doResult.error);
    deliveryOrders = doResult.data ?? [];
  }

  const doToSoMap = new Map(
    deliveryOrders.map((row) => [String(row.do_id), String(row.so_id)]),
  );
  const doIds = deliveryOrders.map((row) => row.do_id);

  /** @type {Array<{ invoice_id: any, do_id: any, total_amount: string, invoice_status: string }>} */
  let activeInvoices = [];
  if (doIds.length > 0) {
    const invResult = await supabase
      .from("invoices")
      .select("invoice_id, do_id, total_amount, invoice_status")
      .in("do_id", doIds)
      .not("invoice_status", "in", '("DRAFT","CANCELLED")');

    if (invResult.error) throw mapDatabaseError(invResult.error);
    activeInvoices = invResult.data ?? [];
  }

  const invoiceIds = activeInvoices.map((inv) => inv.invoice_id);

  const [invAllocResult, creditNotesResult, receiptAllocResult] =
    await Promise.all([
      invoiceIds.length > 0
        ? supabase
            .from("receipt_allocations")
            .select("invoice_id, receipt_id, applied_amount")
            .in("invoice_id", invoiceIds)
        : Promise.resolve({ data: [], error: null }),
      invoiceIds.length > 0
        ? supabase
            .from("credit_notes")
            .select("invoice_id, cn_amount")
            .in("invoice_id", invoiceIds)
        : Promise.resolve({ data: [], error: null }),
      validatedReceiptIds.length > 0
        ? supabase
            .from("receipt_allocations")
            .select("receipt_id, applied_amount")
            .in("receipt_id", validatedReceiptIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

  if (invAllocResult.error) throw mapDatabaseError(invAllocResult.error);
  if (creditNotesResult.error) throw mapDatabaseError(creditNotesResult.error);
  if (receiptAllocResult.error) throw mapDatabaseError(receiptAllocResult.error);

  // 1. Peta pembayaran VALIDATED & credit note per invoice_id + akumulasi tagihan per so_id
  /** @type {Map<string, bigint>} */
  const paidPerInvoiceBig = new Map();
  for (const alloc of invAllocResult.data ?? []) {
    // Hanya hitung alokasi dari cash receipt yang sudah VALIDATED
    if (!validatedReceiptIdSet.has(String(alloc.receipt_id))) continue;
    const invKey = String(alloc.invoice_id);
    const prev = paidPerInvoiceBig.get(invKey) ?? 0n;
    paidPerInvoiceBig.set(
      invKey,
      prev + numericStringToMinorBigInt(alloc.applied_amount, "appliedAmount"),
    );
  }

  /** @type {Map<string, bigint>} */
  const creditedPerInvoiceBig = new Map();
  for (const cn of creditNotesResult.data ?? []) {
    const invKey = String(cn.invoice_id);
    const prev = creditedPerInvoiceBig.get(invKey) ?? 0n;
    creditedPerInvoiceBig.set(
      invKey,
      prev + numericStringToMinorBigInt(cn.cn_amount, "cnAmount"),
    );
  }

  /** @type {Map<string, bigint>} */
  const billedPerSoBig = new Map();
  let outstandingArBig = 0n;

  for (const inv of activeInvoices) {
    const invTotalBig = numericStringToMinorBigInt(
      inv.total_amount,
      "invoiceTotal",
    );
    const soKey = doToSoMap.get(String(inv.do_id));
    if (soKey) {
      billedPerSoBig.set(soKey, (billedPerSoBig.get(soKey) ?? 0n) + invTotalBig);
    }

    if (OPEN_AR_INVOICE_STATUSES.has(inv.invoice_status)) {
      const invKey = String(inv.invoice_id);
      const paidBig = paidPerInvoiceBig.get(invKey) ?? 0n;
      const creditedBig = creditedPerInvoiceBig.get(invKey) ?? 0n;
      const remainingInvBig = invTotalBig - paidBig - creditedBig;
      if (remainingInvBig > 0n) {
        outstandingArBig += remainingInvBig;
      }
    }
  }

  // 2. Hitung Unbilled Released SO (tanpa double-counting terhadap invoice yang sudah terbit)
  let unbilledReleasedSoBig = 0n;
  for (const so of customerSos) {
    if (!RELEASED_SO_STATUSES.has(so.order_status)) continue;
    const soTotalBig = numericStringToMinorBigInt(so.total_amount, "soTotal");
    const alreadyBilledBig = billedPerSoBig.get(String(so.so_id)) ?? 0n;
    const unbilledBig = soTotalBig - alreadyBilledBig;
    if (unbilledBig > 0n) {
      unbilledReleasedSoBig += unbilledBig;
    }
  }

  // 3. Hitung Unallocated Validated Receipts
  /** @type {Map<string, bigint>} */
  const allocatedPerReceiptBig = new Map();
  for (const alloc of receiptAllocResult.data ?? []) {
    const rKey = String(alloc.receipt_id);
    allocatedPerReceiptBig.set(
      rKey,
      (allocatedPerReceiptBig.get(rKey) ?? 0n) +
        numericStringToMinorBigInt(alloc.applied_amount, "appliedAmount"),
    );
  }

  let unallocatedReceiptsBig = 0n;
  for (const receipt of validatedReceipts) {
    const receivedBig = numericStringToMinorBigInt(
      receipt.amount_received,
      "amountReceived",
    );
    const allocatedBig =
      allocatedPerReceiptBig.get(String(receipt.receipt_id)) ?? 0n;
    const unallocatedBig = receivedBig - allocatedBig;
    if (unallocatedBig > 0n) {
      unallocatedReceiptsBig += unallocatedBig;
    }
  }

  const rawPriorExposureBig =
    outstandingArBig + unbilledReleasedSoBig - unallocatedReceiptsBig;
  const priorExposureBig = rawPriorExposureBig > 0n ? rawPriorExposureBig : 0n;

  return {
    outstandingArMinor: fromMinorBigIntToSafeInt(
      outstandingArBig,
      "outstandingAr",
    ),
    unbilledReleasedSoMinor: fromMinorBigIntToSafeInt(
      unbilledReleasedSoBig,
      "unbilledReleasedSo",
    ),
    unallocatedReceiptsMinor: fromMinorBigIntToSafeInt(
      unallocatedReceiptsBig,
      "unallocatedReceipts",
    ),
    priorExposureMinor: fromMinorBigIntToSafeInt(
      priorExposureBig,
      "creditExposure",
    ),
  };
}

/**
 * Menyimpan baris header `public.sales_orders`.
 */
export async function insertSalesOrderHeaderRow(insertRow) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("sales_orders")
    .insert(insertRow)
    .select(SO_HEADER_COLUMNS)
    .single();

  if (error) throw mapDatabaseError(error);
  return data;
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
