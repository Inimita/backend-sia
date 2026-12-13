/**
 * Repository Akses Data & Transaksi Atomik — Modul Billing / Invoicing, 3-Way Match, & AR
 * Mendukung penuh RPC PL/pgSQL atomik (`012_invoices_three_way_match_ar.sql`) termasuk
 * `public.invoice_delivery_orders` dan `public.ar_ledgers`, dengan fallback kompensasi otomatis ke `010`.
 */

import {
  minorToNumericString,
  numericStringToMinorBigInt,
} from "../../core-bridge/money.bridge.js";
import { getSupabaseAdmin } from "../../infra/supabase-admin.js";
import { getJakartaToday } from "../../lib/dates.js";
import {
  badRequestError,
  conflictError,
  mapDatabaseError,
  notFoundError,
} from "../../lib/errors.js";

const INVOICE_RELATIONAL_SELECT = [
  "*",
  "delivery_orders(do_id, do_number, so_id, sales_orders(so_id, so_number, customer_id, customers(customer_id, customer_code, customer_name)))",
  "invoice_details(invoice_detail_id, invoice_id, product_id, quantity, unit_price, line_total)",
].join(", ");

function getInvoiceExtendedMetaCache() {
  if (!globalThis.__revenueInvoiceExtendedMetaCache) {
    globalThis.__revenueInvoiceExtendedMetaCache = new Map();
  }
  return globalThis.__revenueInvoiceExtendedMetaCache;
}

export function saveInvoiceExtendedMetaOverlay(invoiceId, patch) {
  const store = getInvoiceExtendedMetaCache();
  const key = String(invoiceId);
  const existing = store.get(key) ?? {};
  store.set(key, { ...existing, ...patch });
}

export function getInvoiceExtendedMetaOverlay(invoiceId) {
  return getInvoiceExtendedMetaCache().get(String(invoiceId)) ?? null;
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
    code === "PGRST204" ||
    code === "PGRST205" ||
    msg.includes("invoice_delivery_orders") ||
    msg.includes("core_sync_")
  );
}

function mapInvoiceRpcError(rpcError) {
  const code = String(rpcError?.code ?? "");
  const msg = String(rpcError?.message ?? "");

  if (code === "P0002") {
    if (msg.includes("DELIVERY_ORDER_NOT_FOUND")) {
      return notFoundError(
        `Delivery Order tidak ditemukan (${msg}).`,
        "DELIVERY_ORDER_NOT_FOUND",
      );
    }
    return notFoundError(
      "Sales Order tidak ditemukan.",
      "SALES_ORDER_NOT_FOUND",
    );
  }

  if (code === "P0003") {
    return conflictError(
      `Seluruh Delivery Order wajib berstatus SIGNED sebelum ditagih (${msg}).`,
      "DO_NOT_SIGNED",
    );
  }

  if (code === "P0004") {
    return badRequestError(
      `Seluruh Delivery Order wajib berasal dari Sales Order yang sama (${msg}).`,
      "DO_SO_MISMATCH",
    );
  }

  if (code === "P0005") {
    return conflictError(
      `Terdapat Delivery Order yang sudah pernah ditagih di faktur aktif (${msg}).`,
      "DO_ALREADY_INVOICED",
    );
  }

  return mapDatabaseError(rpcError);
}

/**
 * Mengambil seluruh data referensi yang dibutuhkan mesin 3-Way Matching dalam batch minimal:
 * - Sales Order + Customer (`payment_term_days`) + `sales_order_details`
 * - Daftar Delivery Orders yang diminta (`delivery_orders` + `delivery_details`)
 * - Seluruh faktur aktif (`invoice_status <> 'CANCELLED'`) pada SO tersebut maupun yang terkait dengan `deliveryOrderIds`
 *
 * @param {{ salesOrderId: number, deliveryOrderIds: number[] }} params
 */
export async function findThreeWayMatchContext({
  salesOrderId,
  deliveryOrderIds,
}) {
  const supabase = getSupabaseAdmin();
  const soIdStr = String(salesOrderId);
  const doIdStrs = deliveryOrderIds.map(String);

  const [
    soResult,
    soDetailsResult,
    requestedDosResult,
    requestedDoDetailsResult,
    allSoDosResult,
  ] = await Promise.all([
    supabase
      .from("sales_orders")
      .select(
        "so_id, so_number, customer_id, subtotal, discount_amount, total_amount, order_status, credit_status, customers(customer_id, customer_code, customer_name, customer_status, payment_term_days)",
      )
      .eq("so_id", soIdStr)
      .maybeSingle(),
    supabase
      .from("sales_order_details")
      .select("so_detail_id, so_id, product_id, quantity, unit_price, line_total")
      .eq("so_id", soIdStr)
      .order("so_detail_id", { ascending: true }),
    supabase
      .from("delivery_orders")
      .select(
        "do_id, so_id, do_number, delivery_date, delivery_status, signed_by_name, signed_do_file, signed_do_date, signed_at",
      )
      .in("do_id", doIdStrs),
    supabase
      .from("delivery_details")
      .select("do_detail_id, do_id, product_id, qty_shipped")
      .in("do_id", doIdStrs),
    supabase
      .from("delivery_orders")
      .select("do_id")
      .eq("so_id", soIdStr)
      .neq("delivery_status", "CANCELLED"),
  ]);

  if (soResult.error) throw mapDatabaseError(soResult.error);
  if (soDetailsResult.error) throw mapDatabaseError(soDetailsResult.error);
  if (requestedDosResult.error) throw mapDatabaseError(requestedDosResult.error);
  if (requestedDoDetailsResult.error) {
    throw mapDatabaseError(requestedDoDetailsResult.error);
  }
  if (allSoDosResult.error) throw mapDatabaseError(allSoDosResult.error);

  if (!soResult.data) {
    return null;
  }

  const allCandidateDoIds = [
    ...new Set([
      ...doIdStrs,
      ...(allSoDosResult.data ?? []).map((r) => String(r.do_id)),
    ]),
  ];

  // Ambil faktur aktif baik melalui primary do_id maupun tabel relasi invoice_delivery_orders
  const [primaryInvoicesRes, junctionLinksRes] = await Promise.all([
    allCandidateDoIds.length > 0
      ? supabase
          .from("invoices")
          .select("*, invoice_details(invoice_id, product_id, quantity)")
          .in("do_id", allCandidateDoIds)
          .neq("invoice_status", "CANCELLED")
      : Promise.resolve({ data: [], error: null }),
    allCandidateDoIds.length > 0
      ? supabase
          .from("invoice_delivery_orders")
          .select("invoice_id, do_id")
          .in("do_id", allCandidateDoIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (primaryInvoicesRes.error) throw mapDatabaseError(primaryInvoicesRes.error);
  if (
    junctionLinksRes.error &&
    !isMissingOptionalSchemaError(junctionLinksRes.error)
  ) {
    throw mapDatabaseError(junctionLinksRes.error);
  }

  const activeInvoicesById = new Map();
  for (const inv of primaryInvoicesRes.data ?? []) {
    activeInvoicesById.set(String(inv.invoice_id), inv);
  }

  // Jika ada tautan lewat invoice_delivery_orders yang belum terambil lewat primary do_id, muat fakturnya
  const extraInvIds = [
    ...new Set(
      (junctionLinksRes.data ?? [])
        .map((r) => String(r.invoice_id))
        .filter((id) => !activeInvoicesById.has(id)),
    ),
  ];

  if (extraInvIds.length > 0) {
    const extraInvRes = await supabase
      .from("invoices")
      .select("*, invoice_details(invoice_id, product_id, quantity)")
      .in("invoice_id", extraInvIds)
      .neq("invoice_status", "CANCELLED");

    if (extraInvRes.error) throw mapDatabaseError(extraInvRes.error);
    for (const inv of extraInvRes.data ?? []) {
      activeInvoicesById.set(String(inv.invoice_id), inv);
    }
  }

  // Petakan do_id -> invoice_number yang sudah pernah menagihnya
  /** @type {Map<string, string>} */
  const invoicedDoMap = new Map();
  for (const inv of activeInvoicesById.values()) {
    invoicedDoMap.set(String(inv.do_id), inv.invoice_number);

    // Sertakan juga tautan multi-DO dari cache overlay (jika berjalan di mode fallback 010)
    const overlay = getInvoiceExtendedMetaOverlay(inv.invoice_id);
    for (const d of overlay?.linkedDos ?? []) {
      invoicedDoMap.set(String(d.doId), inv.invoice_number);
    }
  }

  for (const link of junctionLinksRes.data ?? []) {
    const activeInv = activeInvoicesById.get(String(link.invoice_id));
    if (activeInv) {
      invoicedDoMap.set(String(link.do_id), activeInv.invoice_number);
    }
  }

  const soDoIdSet = new Set(
    (allSoDosResult.data ?? []).map((r) => String(r.do_id)),
  );
  const existingSoActiveInvoices = [...activeInvoicesById.values()].filter(
    (inv) =>
      (inv.so_id !== undefined &&
        inv.so_id !== null &&
        String(inv.so_id) === soIdStr) ||
      soDoIdSet.has(String(inv.do_id)),
  );

  return {
    soRow: soResult.data,
    soDetailRows: soDetailsResult.data ?? [],
    requestedDoRows: requestedDosResult.data ?? [],
    requestedDoDetailRows: requestedDoDetailsResult.data ?? [],
    invoicedDoMap,
    existingSoActiveInvoices,
  };
}

/**
 * Mengeksekusi pembuatan Invoice, detail item, tautan multi-DO, dan jurnal Piutang Usaha (`ar_ledgers`)
 * dalam satu transaksi atomik.
 */
export async function createInvoiceAtomicTx({
  salesOrderId,
  soNumber,
  customerId,
  customerName,
  linkedDos,
  invoiceNumber,
  efakturNumber,
  invoiceDate,
  dueDate,
  issuedAtIso,
  subtotalMinor,
  discountTotalMinor,
  dppMinor,
  dppNilaiLainMinor,
  idTarifPpn,
  taxRateBps,
  taxAmountMinor,
  grandTotalMinor,
  notes,
  actorUserId,
  items,
}) {
  const supabase = getSupabaseAdmin();
  const deliveryOrderIds = linkedDos.map((d) => Number(d.doId));

  const subtotalNum = minorToNumericString(subtotalMinor, "subtotal");
  const discountNum = minorToNumericString(discountTotalMinor, "discountTotal");
  const dppNum = minorToNumericString(dppMinor, "dpp");
  const dppNilaiLainNum =
    dppNilaiLainMinor !== undefined && dppNilaiLainMinor !== null
      ? minorToNumericString(dppNilaiLainMinor, "dppNilaiLain")
      : null;
  const ppnNum = minorToNumericString(taxAmountMinor, "taxAmount");
  const grandTotalNum = minorToNumericString(grandTotalMinor, "grandTotal");

  const baseRpcPayload = {
    p_so_id: Number(salesOrderId),
    p_do_ids: deliveryOrderIds,
    p_invoice_number: invoiceNumber,
    p_invoice_date: invoiceDate,
    p_due_date: dueDate,
    p_issued_at: issuedAtIso,
    p_subtotal: subtotalNum,
    p_discount_amount: discountNum,
    p_dpp: dppNum,
    p_ppn: ppnNum,
    p_total_amount: grandTotalNum,
    p_tax_rate_bps: taxRateBps,
    p_efaktur_number: efakturNumber ?? null,
    p_notes: notes ?? null,
    p_actor_id: actorUserId,
    p_items: items.map((it) => ({
      product_id: it.productId,
      quantity: it.quantity,
      unit_price: minorToNumericString(it.unitPriceMinor, "unitPrice"),
    })),
  };

  let rpcRes = await supabase.rpc("rev_create_invoice_tx", {
    ...baseRpcPayload,
    p_dpp_nilai_lain: dppNilaiLainNum,
    p_id_tarif_ppn: idTarifPpn ?? null,
  });

  if (rpcRes.error && isMissingRpcFunctionError(rpcRes.error)) {
    // Kompatibel jika DB masih memakai signature 16-parameter sebelum migration 018
    rpcRes = await supabase.rpc("rev_create_invoice_tx", baseRpcPayload);
  }

  if (!rpcRes.error) {
    const invoiceId = Number(rpcRes.data?.invoice_id);
    saveInvoiceExtendedMetaOverlay(invoiceId, {
      salesOrderId: Number(salesOrderId),
      soNumber,
      customerId: Number(customerId),
      customerName,
      linkedDos,
      issuedAt: issuedAtIso,
      dppNilaiLainMinor,
      idTarifPpn,
      taxRateBps,
      notes: notes ?? null,
      createdByUserId: actorUserId,
    });
    return { invoiceId };
  }

  if (!isMissingRpcFunctionError(rpcRes.error)) {
    throw mapInvoiceRpcError(rpcRes.error);
  }

  // Fallback kompatibel skema dasar 010_revenue_tables.sql dengan kompensasi rollback penuh
  const { data: createdInv, error: invErr } = await supabase
    .from("invoices")
    .insert({
      invoice_number: invoiceNumber,
      do_id: deliveryOrderIds[0],
      invoice_date: invoiceDate,
      due_date: dueDate,
      subtotal: subtotalNum,
      discount_amount: discountNum,
      dpp: dppNum,
      ppn: ppnNum,
      total_amount: grandTotalNum,
      efaktur_number: efakturNumber ?? null,
      invoice_status: "ISSUED",
    })
    .select("invoice_id")
    .single();

  if (invErr) throw mapDatabaseError(invErr);
  const createdInvoiceId = createdInv.invoice_id;

  try {
    const detailRows = items.map((it) => ({
      invoice_id: createdInvoiceId,
      product_id: it.productId,
      quantity: it.quantity,
      unit_price: minorToNumericString(it.unitPriceMinor, "unitPrice"),
    }));

    const { error: detailsErr } = await supabase
      .from("invoice_details")
      .insert(detailRows);
    if (detailsErr) throw mapDatabaseError(detailsErr);

    // Simpan tautan multi-DO jika tabel 012 sudah ada
    const junctionRows = deliveryOrderIds.map((doId) => ({
      invoice_id: createdInvoiceId,
      do_id: doId,
    }));
    const { error: junctionErr } = await supabase
      .from("invoice_delivery_orders")
      .insert(junctionRows);
    if (junctionErr && !isMissingOptionalSchemaError(junctionErr)) {
      throw mapDatabaseError(junctionErr);
    }

    // Hitung saldo berjalan AR customer menggunakan BigInt lalu insert ke public.ar_ledgers
    const { data: prevLedgers, error: prevArErr } = await supabase
      .from("ar_ledgers")
      .select("debit, credit")
      .eq("customer_id", String(customerId));
    if (prevArErr) throw mapDatabaseError(prevArErr);

    let prevArBalanceBig = 0n;
    for (const row of prevLedgers ?? []) {
      prevArBalanceBig +=
        numericStringToMinorBigInt(row.debit, "debit") -
        numericStringToMinorBigInt(row.credit, "credit");
    }
    const newArBalanceBig = prevArBalanceBig + BigInt(grandTotalMinor);

    const { error: arInsertErr } = await supabase.from("ar_ledgers").insert({
      customer_id: Number(customerId),
      invoice_id: createdInvoiceId,
      transaction_type: "INVOICE",
      transaction_date: invoiceDate,
      debit: grandTotalNum,
      credit: "0.00",
      balance: minorToNumericString(newArBalanceBig, "balance"),
    });
    if (arInsertErr) throw mapDatabaseError(arInsertErr);

    saveInvoiceExtendedMetaOverlay(createdInvoiceId, {
      salesOrderId: Number(salesOrderId),
      soNumber,
      customerId: Number(customerId),
      customerName,
      linkedDos,
      issuedAt: issuedAtIso,
      taxRateBps,
      notes: notes ?? null,
      createdByUserId: actorUserId,
    });

    return { invoiceId: Number(createdInvoiceId) };
  } catch (fallbackErr) {
    await supabase
      .from("ar_ledgers")
      .delete()
      .eq("invoice_id", createdInvoiceId);
    await supabase
      .from("invoice_delivery_orders")
      .delete()
      .eq("invoice_id", createdInvoiceId);
    await supabase
      .from("invoices")
      .delete()
      .eq("invoice_id", createdInvoiceId);
    throw fallbackErr;
  }
}

/**
 * Menyimpan hasil sinkronisasi adapter Core `transaksi` & pajak pada metadata Invoice (non-blocking).
 */
export async function persistInvoiceCoreSyncResult(invoiceId, syncResult) {
  saveInvoiceExtendedMetaOverlay(invoiceId, { coreSyncResult: syncResult });

  try {
    const supabase = getSupabaseAdmin();
    await supabase
      .from("invoices")
      .update({
        core_sync_status: syncResult.status ?? "DRY_RUN",
        core_sync_meta: syncResult,
      })
      .eq("invoice_id", String(invoiceId));
  } catch {
    // Aman diabaikan jika kolom 012 belum tersedia
  }
}

/**
 * Mengambil data batch pendukung untuk kumpulan `invoiceIds` tanpa N+1:
 * - Tautan multi-DO (`invoice_delivery_orders` + `delivery_orders.do_number`)
 * - Total pembayaran VALIDATED (`paidPerInvoiceBig`)
 * - Total credit notes (`creditedPerInvoiceBig`)
 * @param {Array<number | string>} invoiceIds
 */
export async function findInvoicesFinancialAndDoEnrichmentBatch(invoiceIds) {
  const uniqueIds = [
    ...new Set((invoiceIds ?? []).map((id) => String(id)).filter(Boolean)),
  ];

  /** @type {Map<string, Array<{ doId: number, doNumber: string }>>} */
  const linkedDosByInvoice = new Map();
  /** @type {Map<string, bigint>} */
  const paidByInvoiceBig = new Map();
  /** @type {Map<string, bigint>} */
  const creditedByInvoiceBig = new Map();

  if (uniqueIds.length === 0) {
    return { linkedDosByInvoice, paidByInvoiceBig, creditedByInvoiceBig };
  }

  const supabase = getSupabaseAdmin();
  const [junctionRes, allocRes, cnRes] = await Promise.all([
    supabase
      .from("invoice_delivery_orders")
      .select("invoice_id, do_id, delivery_orders(do_id, do_number)")
      .in("invoice_id", uniqueIds),
    supabase
      .from("receipt_allocations")
      .select("allocation_id, invoice_id, receipt_id, applied_amount")
      .in("invoice_id", uniqueIds),
    supabase
      .from("credit_notes")
      .select("cn_id, invoice_id, cn_amount")
      .in("invoice_id", uniqueIds),
  ]);

  if (junctionRes.error && !isMissingOptionalSchemaError(junctionRes.error)) {
    throw mapDatabaseError(junctionRes.error);
  }
  if (allocRes.error) throw mapDatabaseError(allocRes.error);
  if (cnRes.error) throw mapDatabaseError(cnRes.error);

  for (const row of junctionRes.data ?? []) {
    const invKey = String(row.invoice_id);
    const doRel = Array.isArray(row.delivery_orders)
      ? row.delivery_orders[0]
      : row.delivery_orders;
    const list = linkedDosByInvoice.get(invKey) ?? [];
    list.push({
      doId: Number(row.do_id),
      doNumber: doRel?.do_number ?? `DO-#${row.do_id}`,
    });
    linkedDosByInvoice.set(invKey, list);
  }

  const allocations = allocRes.data ?? [];
  const receiptIds = [
    ...new Set(allocations.map((a) => String(a.receipt_id)).filter(Boolean)),
  ];

  const validatedReceiptSet = new Set();
  if (receiptIds.length > 0) {
    const receiptsRes = await supabase
      .from("cash_receipts")
      .select("receipt_id, receipt_status")
      .in("receipt_id", receiptIds)
      .eq("receipt_status", "VALIDATED");

    if (receiptsRes.error) throw mapDatabaseError(receiptsRes.error);
    for (const r of receiptsRes.data ?? []) {
      validatedReceiptSet.add(String(r.receipt_id));
    }
  }

  const seenAllocIds = new Set();
  for (const alloc of allocations) {
    const allocKey =
      alloc.allocation_id !== undefined && alloc.allocation_id !== null
        ? String(alloc.allocation_id)
        : `${alloc.receipt_id}:${alloc.invoice_id}`;
    if (seenAllocIds.has(allocKey)) continue;
    seenAllocIds.add(allocKey);

    if (!validatedReceiptSet.has(String(alloc.receipt_id))) continue;
    const invKey = String(alloc.invoice_id);
    paidByInvoiceBig.set(
      invKey,
      (paidByInvoiceBig.get(invKey) ?? 0n) +
        numericStringToMinorBigInt(alloc.applied_amount, "appliedAmount"),
    );
  }

  const seenCnIds = new Set();
  for (const cn of cnRes.data ?? []) {
    if (cn.cn_id !== undefined && cn.cn_id !== null) {
      const cnKey = String(cn.cn_id);
      if (seenCnIds.has(cnKey)) continue;
      seenCnIds.add(cnKey);
    }
    const invKey = String(cn.invoice_id);
    creditedByInvoiceBig.set(
      invKey,
      (creditedByInvoiceBig.get(invKey) ?? 0n) +
        numericStringToMinorBigInt(cn.cn_amount, "cnAmount"),
    );
  }

  return { linkedDosByInvoice, paidByInvoiceBig, creditedByInvoiceBig };
}

/**
 * Mengambil satu baris Invoice lengkap beserta relasi & entri `ar_ledgers` berdasarkan `invoice_id`.
 * @param {string} invoiceId
 */
export async function findInvoiceById(invoiceId) {
  const supabase = getSupabaseAdmin();
  const [invRes, arRes] = await Promise.all([
    supabase
      .from("invoices")
      .select(INVOICE_RELATIONAL_SELECT)
      .eq("invoice_id", invoiceId)
      .maybeSingle(),
    supabase
      .from("ar_ledgers")
      .select("*")
      .eq("invoice_id", invoiceId)
      .order("ar_ledger_id", { ascending: true }),
  ]);

  if (invRes.error) throw mapDatabaseError(invRes.error);
  if (arRes.error) throw mapDatabaseError(arRes.error);

  if (!invRes.data) return null;
  return {
    invoiceRow: invRes.data,
    arLedgerRows: arRes.data ?? [],
  };
}

/**
 * Mengambil halaman daftar Invoices terfilter secara batch (mendukung `customerId`, `salesOrderId`,
 * `status`, `overdueOnly`, `page`, `limit`, dan `cursor`).
 */
export async function findInvoicesPage({
  customerId,
  salesOrderId,
  status,
  overdueOnly,
  page,
  limit,
  afterInvoiceId,
}) {
  const supabase = getSupabaseAdmin();

  /** @type {string[] | null} */
  let filteredDoIds = null;
  if (customerId || salesOrderId) {
    let soQuery = supabase.from("sales_orders").select("so_id");
    if (customerId) {
      soQuery = soQuery.eq("customer_id", customerId);
    }
    if (salesOrderId) {
      soQuery = soQuery.eq("so_id", salesOrderId);
    }
    const { data: matchedSos, error: soErr } = await soQuery;
    if (soErr) throw mapDatabaseError(soErr);

    const matchedSoIds = (matchedSos ?? []).map((r) => String(r.so_id));
    if (matchedSoIds.length === 0) {
      return { rows: [], total: 0 };
    }

    const { data: matchedDos, error: doErr } = await supabase
      .from("delivery_orders")
      .select("do_id")
      .in("so_id", matchedSoIds);
    if (doErr) throw mapDatabaseError(doErr);

    filteredDoIds = (matchedDos ?? []).map((r) => String(r.do_id));
    if (filteredDoIds.length === 0) {
      return { rows: [], total: 0 };
    }
  }

  const todayJakarta = getJakartaToday();
  const applyFilters = (q) => {
    let builder = q;
    if (filteredDoIds !== null) {
      builder = builder.in("do_id", filteredDoIds);
    }
    if (status) {
      builder = builder.eq("invoice_status", status);
    }
    if (overdueOnly) {
      builder = builder
        .in("invoice_status", ["ISSUED", "PARTIALLY_PAID", "OVERDUE"])
        .lt("due_date", todayJakarta);
    }
    return builder;
  };

  const countQuery = applyFilters(
    supabase
      .from("invoices")
      .select("invoice_id", { count: "exact", head: true }),
  );

  let dataQuery = applyFilters(
    supabase.from("invoices").select(INVOICE_RELATIONAL_SELECT),
  ).order("invoice_id", { ascending: true });

  if (afterInvoiceId !== null) {
    dataQuery = dataQuery.gt("invoice_id", afterInvoiceId).limit(limit + 1);
  } else if (page !== undefined && page > 1) {
    const startOffset = (page - 1) * limit;
    dataQuery = dataQuery.range(startOffset, startOffset + limit);
  } else {
    dataQuery = dataQuery.limit(limit + 1);
  }

  const [countRes, dataRes] = await Promise.all([countQuery, dataQuery]);

  if (countRes.error) throw mapDatabaseError(countRes.error);
  if (dataRes.error) throw mapDatabaseError(dataRes.error);

  return {
    rows: dataRes.data ?? [],
    total: countRes.count ?? 0,
  };
}

export async function cancelInvoiceByIdTx(invoiceId, reason) {
  const supabase = getSupabaseAdmin();
  const rpcRes = await supabase.rpc("rev_cancel_invoice_tx", {
    p_invoice_id: Number(invoiceId),
    p_alasan: reason,
  });

  if (!rpcRes.error) {
    return rpcRes.data;
  }

  if (!isMissingRpcFunctionError(rpcRes.error)) {
    throw mapInvoiceRpcError(rpcRes.error);
  }

  const { data, error } = await supabase
    .from("invoices")
    .update({
      invoice_status: "CANCELLED",
      notes: reason,
    })
    .eq("invoice_id", Number(invoiceId))
    .select("*")
    .single();

  if (error) {
    throw mapDatabaseError(error);
  }
  return data;
}
