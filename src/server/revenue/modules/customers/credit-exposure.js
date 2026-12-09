/**
 * Kalkulator Batch Credit Exposure Customer (Anti N+1 Query & Anti Double-Counting)
 *
 * Rumus kanonik bersama untuk `customers` (`activeExposure`) dan `sales-orders` (`priorExposure`):
 *   Exposure = max(0, Outstanding AR Invoices + Unbilled Released SO - Unallocated Validated Receipts)
 *
 * Seluruh aritmetika uang dijalankan murni menggunakan `BigInt` (`money.bridge.js`).
 */

import {
  fromMinorBigIntToSafeInt,
  numericStringToMinorBigInt,
} from "../../core-bridge/money.bridge.js";
import { getSupabaseAdmin } from "../../infra/supabase-admin.js";
import { mapDatabaseError } from "../../lib/errors.js";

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

/**
 * @typedef {{
 *   outstandingArMinor: number,
 *   unbilledReleasedSoMinor: number,
 *   unallocatedReceiptsMinor: number,
 *   priorExposureMinor: number,
 *   activeExposureMinor: number
 * }} CustomerExposureBreakdown
 */

const ZERO_EXPOSURE = Object.freeze({
  outstandingArMinor: 0,
  unbilledReleasedSoMinor: 0,
  unallocatedReceiptsMinor: 0,
  priorExposureMinor: 0,
  activeExposureMinor: 0,
});

/**
 * Menghitung Credit Exposure untuk banyak customer sekaligus secara batch (O(1) query roundtrips).
 * Memisahkan agregasi `receipt_allocations` untuk `invoice_id` dan `receipt_id` beserta deduplikasi
 * berdasarkan `allocation_id` agar tidak pernah terjadi double-counting.
 *
 * @param {Array<number | string>} customerIds
 * @returns {Promise<Map<string, CustomerExposureBreakdown>>}
 */
export async function computeBatchCustomerExposure(customerIds) {
  const uniqueCustomerIds = [
    ...new Set(
      (customerIds ?? [])
        .map((id) => (id === null || id === undefined ? "" : String(id).trim()))
        .filter(Boolean),
    ),
  ];

  /** @type {Map<string, CustomerExposureBreakdown>} */
  const resultMap = new Map();
  if (uniqueCustomerIds.length === 0) {
    return resultMap;
  }

  /** @type {Map<string, { outstandingArBig: bigint, unbilledReleasedSoBig: bigint, unallocatedReceiptsBig: bigint }>} */
  const accumulators = new Map();
  for (const cid of uniqueCustomerIds) {
    accumulators.set(cid, {
      outstandingArBig: 0n,
      unbilledReleasedSoBig: 0n,
      unallocatedReceiptsBig: 0n,
    });
  }

  const supabase = getSupabaseAdmin();

  // Batch Tahap 1: Ambil seluruh SO non-CANCELLED & Cash Receipts VALIDATED milik daftar customer
  const [soResult, validatedReceiptsResult] = await Promise.all([
    supabase
      .from("sales_orders")
      .select("so_id, customer_id, total_amount, order_status")
      .in("customer_id", uniqueCustomerIds)
      .neq("order_status", "CANCELLED"),
    supabase
      .from("cash_receipts")
      .select("receipt_id, customer_id, amount_received")
      .in("customer_id", uniqueCustomerIds)
      .eq("receipt_status", "VALIDATED"),
  ]);

  if (soResult.error) throw mapDatabaseError(soResult.error);
  if (validatedReceiptsResult.error) {
    throw mapDatabaseError(validatedReceiptsResult.error);
  }

  const salesOrders = soResult.data ?? [];
  const validatedReceipts = validatedReceiptsResult.data ?? [];

  const soToCustomerMap = new Map(
    salesOrders.map((so) => [String(so.so_id), String(so.customer_id)]),
  );
  const soIds = salesOrders.map((so) => so.so_id);

  const validatedReceiptIdSet = new Set(
    validatedReceipts.map((r) => String(r.receipt_id)),
  );
  const validatedReceiptIds = validatedReceipts.map((r) => r.receipt_id);

  // Batch Tahap 2 (Kondisional): Ambil Delivery Orders terkait SO di atas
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

  // Batch Tahap 3 (Kondisional): Ambil Invoices aktif (bukan DRAFT/CANCELLED)
  /** @type {Array<Record<string, any>>} */
  let activeInvoices = [];
  if (doIds.length > 0) {
    const invResult = await supabase
      .from("invoices")
      .select("*")
      .in("do_id", doIds)
      .not("invoice_status", "in", '("DRAFT","CANCELLED")');

    if (invResult.error) throw mapDatabaseError(invResult.error);
    activeInvoices = invResult.data ?? [];
  }

  const invoiceIds = activeInvoices.map((inv) => inv.invoice_id);

  // Batch Tahap 4 (Kondisional): Pisahkan query & deduplikasi berdasarkan `allocation_id` / `cn_id`
  const [invoiceAllocResult, creditNotesResult, receiptAllocResult] =
    await Promise.all([
      invoiceIds.length > 0
        ? supabase
            .from("receipt_allocations")
            .select("allocation_id, invoice_id, receipt_id, applied_amount")
            .in("invoice_id", invoiceIds)
        : Promise.resolve({ data: [], error: null }),
      invoiceIds.length > 0
        ? supabase
            .from("credit_notes")
            .select("cn_id, invoice_id, cn_amount")
            .in("invoice_id", invoiceIds)
        : Promise.resolve({ data: [], error: null }),
      validatedReceiptIds.length > 0
        ? supabase
            .from("receipt_allocations")
            .select("allocation_id, receipt_id, applied_amount")
            .in("receipt_id", validatedReceiptIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

  if (invoiceAllocResult.error) throw mapDatabaseError(invoiceAllocResult.error);
  if (creditNotesResult.error) throw mapDatabaseError(creditNotesResult.error);
  if (receiptAllocResult.error) throw mapDatabaseError(receiptAllocResult.error);

  // Agregasi Terpisah 1: Alokasi ke Invoice (pengurang Outstanding AR) — deduplikasi `allocation_id`
  /** @type {Map<string, bigint>} */
  const paidPerInvoiceBig = new Map();
  const seenInvoiceAllocationIds = new Set();
  for (const alloc of invoiceAllocResult.data ?? []) {
    const allocIdKey =
      alloc.allocation_id !== undefined && alloc.allocation_id !== null
        ? String(alloc.allocation_id)
        : `${alloc.receipt_id}:${alloc.invoice_id}`;
    if (seenInvoiceAllocationIds.has(allocIdKey)) continue;
    seenInvoiceAllocationIds.add(allocIdKey);

    if (!validatedReceiptIdSet.has(String(alloc.receipt_id))) continue;

    const invKey = String(alloc.invoice_id);
    paidPerInvoiceBig.set(
      invKey,
      (paidPerInvoiceBig.get(invKey) ?? 0n) +
        numericStringToMinorBigInt(alloc.applied_amount, "appliedAmount"),
    );
  }

  // Agregasi Terpisah 2: Credit Notes ke Invoice (pengurang Outstanding AR) — deduplikasi `cn_id`
  /** @type {Map<string, bigint>} */
  const creditedPerInvoiceBig = new Map();
  const seenCreditNoteIds = new Set();
  for (const cn of creditNotesResult.data ?? []) {
    if (cn.cn_id !== undefined && cn.cn_id !== null) {
      const cnKey = String(cn.cn_id);
      if (seenCreditNoteIds.has(cnKey)) continue;
      seenCreditNoteIds.add(cnKey);
    }
    const invKey = String(cn.invoice_id);
    creditedPerInvoiceBig.set(
      invKey,
      (creditedPerInvoiceBig.get(invKey) ?? 0n) +
        numericStringToMinorBigInt(cn.cn_amount, "cnAmount"),
    );
  }

  // Hitung Outstanding AR per Customer & porsi tagihan per SO
  /** @type {Map<string, bigint>} */
  const billedPerSoBig = new Map();

  for (const inv of activeInvoices) {
    const invTotalBig = numericStringToMinorBigInt(
      inv.total_amount,
      "invoiceTotal",
    );
    // Gunakan inv.dpp sebagai pengurang porsi SO (karena so.total_amount merupakan nilai pre-tax / DPP)
    // agar PPN pada faktur parsial tidak mendistorsi sisa Unbilled Released SO.
    const invBilledSoPortionBig =
      inv.dpp !== undefined && inv.dpp !== null
        ? numericStringToMinorBigInt(inv.dpp, "invoiceDpp")
        : invTotalBig;

    const soKey =
      inv.so_id !== undefined && inv.so_id !== null
        ? String(inv.so_id)
        : doToSoMap.get(String(inv.do_id));

    if (soKey) {
      billedPerSoBig.set(
        soKey,
        (billedPerSoBig.get(soKey) ?? 0n) + invBilledSoPortionBig,
      );
    }

    if (!OPEN_AR_INVOICE_STATUSES.has(inv.invoice_status) || !soKey) {
      continue;
    }

    const customerKey = soToCustomerMap.get(soKey);
    const acc = customerKey ? accumulators.get(customerKey) : undefined;
    if (!acc) continue;

    const invKey = String(inv.invoice_id);
    const paidBig = paidPerInvoiceBig.get(invKey) ?? 0n;
    const creditedBig = creditedPerInvoiceBig.get(invKey) ?? 0n;
    const remainingInvBig = invTotalBig - paidBig - creditedBig;
    if (remainingInvBig > 0n) {
      acc.outstandingArBig += remainingInvBig;
    }
  }

  // Hitung Unbilled Released SO per Customer (dikurangi invoice aktif pada SO tsb agar tidak double-counting)
  for (const so of salesOrders) {
    if (!RELEASED_SO_STATUSES.has(so.order_status)) continue;
    const customerKey = String(so.customer_id);
    const acc = accumulators.get(customerKey);
    if (!acc) continue;

    const soTotalBig = numericStringToMinorBigInt(so.total_amount, "soTotal");
    const alreadyBilledBig = billedPerSoBig.get(String(so.so_id)) ?? 0n;
    const unbilledBig = soTotalBig - alreadyBilledBig;
    if (unbilledBig > 0n) {
      acc.unbilledReleasedSoBig += unbilledBig;
    }
  }

  // Agregasi Terpisah 3: Alokasi dari Receipt (pengurang Unallocated Validated Receipts) — deduplikasi `allocation_id`
  /** @type {Map<string, bigint>} */
  const allocatedPerReceiptBig = new Map();
  const seenReceiptAllocationIds = new Set();
  for (const alloc of receiptAllocResult.data ?? []) {
    if (alloc.allocation_id !== undefined && alloc.allocation_id !== null) {
      const allocIdKey = String(alloc.allocation_id);
      if (seenReceiptAllocationIds.has(allocIdKey)) continue;
      seenReceiptAllocationIds.add(allocIdKey);
    }
    const rKey = String(alloc.receipt_id);
    allocatedPerReceiptBig.set(
      rKey,
      (allocatedPerReceiptBig.get(rKey) ?? 0n) +
        numericStringToMinorBigInt(alloc.applied_amount, "appliedAmount"),
    );
  }

  for (const receipt of validatedReceipts) {
    const customerKey = String(receipt.customer_id);
    const acc = accumulators.get(customerKey);
    if (!acc) continue;

    const receivedBig = numericStringToMinorBigInt(
      receipt.amount_received,
      "amountReceived",
    );
    const allocatedBig =
      allocatedPerReceiptBig.get(String(receipt.receipt_id)) ?? 0n;
    const unallocatedBig = receivedBig - allocatedBig;
    if (unallocatedBig > 0n) {
      acc.unallocatedReceiptsBig += unallocatedBig;
    }
  }

  // Finalisasi nilai exposure per customer dalam IDR minor units integer
  for (const [cid, acc] of accumulators.entries()) {
    const rawExposureBig =
      acc.outstandingArBig + acc.unbilledReleasedSoBig - acc.unallocatedReceiptsBig;
    const clampedExposureBig = rawExposureBig > 0n ? rawExposureBig : 0n;
    const exposureMinor = fromMinorBigIntToSafeInt(
      clampedExposureBig,
      "activeExposure",
    );

    resultMap.set(cid, {
      outstandingArMinor: fromMinorBigIntToSafeInt(
        acc.outstandingArBig,
        "outstandingAr",
      ),
      unbilledReleasedSoMinor: fromMinorBigIntToSafeInt(
        acc.unbilledReleasedSoBig,
        "unbilledReleasedSo",
      ),
      unallocatedReceiptsMinor: fromMinorBigIntToSafeInt(
        acc.unallocatedReceiptsBig,
        "unallocatedReceipts",
      ),
      priorExposureMinor: exposureMinor,
      activeExposureMinor: exposureMinor,
    });
  }

  return resultMap;
}

/**
 * Menghitung Credit Exposure untuk satu customer (delegasi ke batch calculator).
 * @param {number | string} customerId
 * @returns {Promise<CustomerExposureBreakdown>}
 */
export async function computeSingleCustomerExposure(customerId) {
  const key = String(customerId);
  const map = await computeBatchCustomerExposure([key]);
  return map.get(key) ?? ZERO_EXPOSURE;
}
