/**
 * Business Service — Modul Sales Orders (`pendapatan`)
 * Mengorkestrasi pembuatan SO, kalkulasi uang deterministik (`money.bridge.js`),
 * pengecekan & reservasi stok (`inventory.bridge.js`), perhitungan Credit Exposure,
 * penegakan Separation of Duties (`assertNotCreator`), optimistic locking, dan audit log.
 */

import { randomBytes } from "node:crypto";
import { syncCashSaleOrderToCoreJournal } from "../../adapters/core-transaction.adapter.js";
import { appendAuditLog } from "../../core-bridge/audit.bridge.js";
import { assertNotCreator } from "../../core-bridge/auth.bridge.js";
import {
  checkStockAvailability,
  getRevenueProductById,
  releaseStockReservation,
  reserveStock,
  REVENUE_WAREHOUSES,
  verifyDispatchableStock,
} from "../../core-bridge/inventory.bridge.js";
import {
  addMinor,
  mulQtyMinor,
  numericStringToMinor,
  percentMinorHalfUp,
  subMinor,
} from "../../core-bridge/money.bridge.js";
import { getJakartaToday } from "../../lib/dates.js";
import {
  conflictError,
  notFoundError,
  unprocessableError,
} from "../../lib/errors.js";
import { decodeCursor, sliceCursorPage } from "../../lib/pagination.js";
import {
  validateBigIntPathParam,
  validateWithSchema,
} from "../../lib/validation.js";
import {
  buildCreditApprovalInsertRow,
  buildDiscountAuthInsertRow,
  buildSalesOrderDetailInsertRows,
  buildSalesOrderHeaderInsertRow,
  buildStockCheckInsertRows,
  mapSalesOrderAggregateToDto,
  mapSalesOrderSummaryRowToDto,
} from "./sales-orders.mapper.js";
import {
  computeCustomerPriorExposure,
  findCustomerForOrder,
  findSalesOrderAggregateById,
  findSalesOrdersPage,
  insertCreditApprovalRow,
  insertDiscountAuthorizationRow,
  insertSalesOrderHeaderRow,
  insertSalesOrderItemRows,
  insertStockCheckRows,
  markSalesOrderCancelledOnFailure,
  saveSalesOrderMetaOverlay,
  updateCreditApprovalDecisionRow,
  updateDiscountAuthorizationDecisionRow,
  updateSalesOrderHeaderWithVersion,
} from "./sales-orders.repository.js";
import {
  confirmSalesOrderBodySchema,
  createSalesOrderBodySchema,
  creditApprovalBodySchema,
  discountApprovalBodySchema,
  discountRateToBps,
  listSalesOrdersQuerySchema,
  STANDARD_DISCOUNT_LIMIT_BPS,
  verifySalesOrderStockBodySchema,
} from "./sales-orders.schema.js";
import { findSalesOrderShipmentContext } from "../delivery-orders/delivery-orders.repository.js";

function generateSalesOrderNumber(soDate) {
  const compactDate = soDate.replaceAll("-", "");
  const suffix = randomBytes(3).toString("hex").toUpperCase();
  return `SO-${compactDate}-${suffix}`;
}

/**
 * Daftar Sales Orders terfilter & terpaginasi (`GET /api/revenue/sales-orders`).
 * @param {URLSearchParams} searchParams
 */
export async function listSalesOrders(searchParams) {
  const rawQuery = {
    search: searchParams.get("search") ?? undefined,
    status: searchParams.get("status") ?? undefined,
    creditStatus: searchParams.get("creditStatus") ?? undefined,
    customerId: searchParams.get("customerId") ?? undefined,
    dateFrom: searchParams.get("dateFrom") ?? undefined,
    dateTo: searchParams.get("dateTo") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
    cursor: searchParams.get("cursor") ?? undefined,
  };

  const query = validateWithSchema(listSalesOrdersQuerySchema, rawQuery);
  const afterSoId = decodeCursor(query.cursor);

  const { rows, total } = await findSalesOrdersPage({
    search: query.search,
    status: query.status,
    creditStatus: query.creditStatus,
    customerId: query.customerId,
    dateFrom: query.dateFrom,
    dateTo: query.dateTo,
    limit: query.limit,
    afterSoId,
  });

  const { pageRows, nextCursor } = sliceCursorPage(
    rows,
    query.limit,
    (row) => row.so_id,
  );

  return {
    items: pageRows.map(mapSalesOrderSummaryRowToDto),
    total,
    nextCursor,
  };
}

/**
 * Detail lengkap satu Sales Order (`GET /api/revenue/sales-orders/[soId]`).
 * @param {unknown} rawSoId
 */
export async function getSalesOrderDetail(rawSoId) {
  const soId = validateBigIntPathParam(rawSoId, "soId");
  const aggregate = await findSalesOrderAggregateById(soId);

  if (!aggregate) {
    throw notFoundError(
      `Sales Order dengan ID ${soId} tidak ditemukan.`,
      "SALES_ORDER_NOT_FOUND",
    );
  }

  return mapSalesOrderAggregateToDto(aggregate);
}

/**
 * Membuat Sales Order baru beserta detail item, stock_checks, dan pengajuan approval bila diperlukan
 * (`POST /api/revenue/sales-orders`).
 *
 * @param {unknown} rawBody
 * @param {{ userId: string, role: string }} actor
 * @param {string | null} [idempotencyKey]
 */
export async function createSalesOrder(rawBody, actor, idempotencyKey = null) {
  const input = validateWithSchema(createSalesOrderBodySchema, rawBody);

  // 1. Validasi keberadaan & status ACTIVE customer
  const customerRow = await findCustomerForOrder(input.customerId);
  if (!customerRow) {
    throw unprocessableError(
      `Customer dengan ID ${input.customerId} tidak ditemukan.`,
      "CUSTOMER_NOT_FOUND",
      { customerId: ["Customer tidak ditemukan."] },
    );
  }

  if (customerRow.customer_status !== "ACTIVE") {
    throw unprocessableError(
      `Sales Order hanya dapat dibuat untuk customer berstatus ACTIVE (status saat ini: ${customerRow.customer_status}).`,
      "CUSTOMER_NOT_ACTIVE",
      { customerId: ["Customer sedang tidak berstatus ACTIVE."] },
    );
  }

  // 2. Cek ketersediaan produk & stok awal melalui inventory.bridge.js
  const stockResults = await checkStockAvailability(
    input.items.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
    })),
  );

  const missingProduct = stockResults.find((res) => !res.exists);
  if (missingProduct) {
    throw unprocessableError(
      `Produk dengan ID ${missingProduct.productId} tidak ditemukan di katalog inventori.`,
      "PRODUCT_NOT_FOUND",
      {
        items: [
          `Produk #${missingProduct.productId} tidak terdaftar di inventori.`,
        ],
      },
    );
  }

  // 2b. Tolak SO yang melebihi stok bebas gudang barang jadi agar tidak ada pesanan
  // yang pasti tidak dapat dipenuhi (stok berasal dari batch Produksi yang sudah disimpan).
  const shortItems = stockResults.filter(
    (res) => res.availabilityResult !== "AVAILABLE",
  );
  if (shortItems.length > 0) {
    const details = shortItems.map((res) => {
      const name = getRevenueProductById(res.productId)?.productName ?? `Produk #${res.productId}`;
      return `${name}: diminta ${res.requestedQty}, tersedia ${res.qtyAvailable} karton.`;
    });
    throw unprocessableError(
      `Stok barang jadi tidak mencukupi. ${details.join(" ")}`,
      "INSUFFICIENT_STOCK",
      { items: details },
    );
  }

  // 3. Kunci harga satuan ke harga jual katalog produk & kalkulasi deterministik via money.bridge.js
  const normalizedItems = input.items.map((item) => {
    const catalogProduct = getRevenueProductById(item.productId);
    const lockedUnitPrice =
      catalogProduct?.sellingPriceMinor ?? item.unitPrice ?? 0;
    return {
      ...item,
      unitPrice: lockedUnitPrice,
    };
  });

  const lineTotalsMinor = normalizedItems.map((item) =>
    mulQtyMinor(item.unitPrice, item.quantity),
  );
  const subtotalMinor = addMinor(...lineTotalsMinor);
  const discountAmountMinor = percentMinorHalfUp(
    subtotalMinor,
    input.discountRate,
  );
  const totalAmountMinor = subMinor(subtotalMinor, discountAmountMinor);

  // 4. Evaluasi kebutuhan otorisasi diskon (> 5.00%) & eksposur kredit customer
  const discountBps = discountRateToBps(input.discountRate);
  const needsDiscountApproval = discountBps > STANDARD_DISCOUNT_LIMIT_BPS;
  const paymentMethod = input.paymentMethod ?? "KREDIT";
  const matchedWarehouse = input.warehouseId
    ? REVENUE_WAREHOUSES.find(
        (w) =>
          w.warehouseId === String(input.warehouseId) ||
          w.warehouseCode === String(input.warehouseId),
      )
    : null;
  const resolvedWarehouseName =
    input.warehouseName ??
    matchedWarehouse?.warehouseName ??
    "Gudang Jadi Cimahi";

  const customerCreditLimitMinor = numericStringToMinor(
    customerRow.credit_limit,
    "creditLimit",
  );
  const exposureBreakdown = await computeCustomerPriorExposure(
    input.customerId,
  );
  const projectedExposureMinor = addMinor(
    exposureBreakdown.priorExposureMinor,
    paymentMethod === "TUNAI" ? 0 : totalAmountMinor,
  );
  const remainingLimitMinor = subMinor(
    customerCreditLimitMinor,
    projectedExposureMinor,
  );

  // Setiap penjualan kredit wajib disetujui manajer (sales_orders:approve);
  // eksposur & sisa plafon dicatat di creditApproval sebagai bahan keputusan.
  const needsCreditApproval =
    paymentMethod === "KREDIT" && totalAmountMinor > 0;

  const initialCreditStatus = needsCreditApproval ? "PENDING" : "NOT_REQUIRED";
  const initialOrderStatus =
    needsDiscountApproval || needsCreditApproval
      ? "PENDING_APPROVAL"
      : paymentMethod === "TUNAI"
        ? "CONFIRMED"
        : "DRAFT";

  const soDate = input.soDate ?? getJakartaToday();
  const soNumber = input.soNumber ?? generateSalesOrderNumber(soDate);

  // 5. Persistensi berurutan dengan kompensasi aman tanpa hard DELETE
  const headerInsertRow = buildSalesOrderHeaderInsertRow({
    soNumber,
    customerId: input.customerId,
    createdBy: actor.userId,
    soDate,
    orderChannel: input.orderChannel,
    warehouseName: resolvedWarehouseName,
    paymentMethod,
    customerPoNumber: input.customerPoNumber ?? null,
    subtotalMinor,
    discountAmountMinor,
    totalAmountMinor,
    orderStatus: initialOrderStatus,
    creditStatus: initialCreditStatus,
  });

  const createdHeader = await insertSalesOrderHeaderRow(headerInsertRow);
  const soId = createdHeader.so_id;
  saveSalesOrderMetaOverlay(soId, {
    warehouseId: input.warehouseId ?? matchedWarehouse?.warehouseId ?? "WH-CMH",
    warehouseName: resolvedWarehouseName,
    paymentMethod,
  });

  try {
    const [createdItems, createdStockChecks] = await Promise.all([
      insertSalesOrderItemRows(
        buildSalesOrderDetailInsertRows(soId, normalizedItems),
      ),
      insertStockCheckRows(
        buildStockCheckInsertRows(soId, stockResults, actor.userId),
      ),
    ]);

    const createdDiscountAuth = needsDiscountApproval
      ? await insertDiscountAuthorizationRow(
          buildDiscountAuthInsertRow({
            soId,
            requestedDiscountRate: input.discountRate,
            businessReason: /** @type {string} */ (input.discountReason),
          }),
        )
      : null;

    const createdCreditApproval = needsCreditApproval
      ? await insertCreditApprovalRow(
          buildCreditApprovalInsertRow({
            soId,
            creditExposureMinor: projectedExposureMinor,
            remainingLimitMinor,
            notes: null,
          }),
        )
      : null;

    const createdDto = mapSalesOrderAggregateToDto({
      headerRow: createdHeader,
      customerRow,
      itemRows: createdItems,
      discountAuthRow: createdDiscountAuth,
      stockCheckRows: createdStockChecks,
      creditApprovalRow: createdCreditApproval,
    });

    if (paymentMethod === "TUNAI" && !needsDiscountApproval) {
      await syncCashSaleOrderToCoreJournal(createdDto, {
        actor,
        idempotencyKey,
      });
    }

    await appendAuditLog({
      actor,
      action: "SALES_ORDER_CREATED",
      entityType: "sales_orders",
      entityId: createdDto.soId,
      before: null,
      after: createdDto,
      metadata: {
        idempotencyKey,
        discountRate: input.discountRate,
        needsDiscountApproval,
        needsCreditApproval,
        exposureBreakdown: {
          ...exposureBreakdown,
          projectedExposureMinor,
          customerCreditLimitMinor,
          remainingLimitMinor,
        },
      },
    });

    return createdDto;
  } catch (childError) {
    await markSalesOrderCancelledOnFailure(soId);
    throw childError;
  }
}

/**
 * Keputusan otorisasi diskon > 5% oleh `MANAGER_APPROVER`
 * (`POST /api/revenue/sales-orders/[soId]/discount-approval`).
 *
 * @param {unknown} rawSoId
 * @param {unknown} rawBody
 * @param {{ userId: string, role: string }} actor
 * @param {string | null} [idempotencyKey]
 */
export async function decideDiscountApproval(
  rawSoId,
  rawBody,
  actor,
  idempotencyKey = null,
) {
  const soId = validateBigIntPathParam(rawSoId, "soId");
  const body = validateWithSchema(discountApprovalBodySchema, rawBody);

  const existing = await findSalesOrderAggregateById(soId);
  if (!existing) {
    throw notFoundError(
      `Sales Order dengan ID ${soId} tidak ditemukan.`,
      "SALES_ORDER_NOT_FOUND",
    );
  }

  // 1. Invariant Non-Negotiable #1: Separation of Duties (notCreator -> 403 SOD_VIOLATION)
  assertNotCreator(actor, existing.headerRow.created_by, "Sales Order");

  // 2. Optimistic locking pada versi root Sales Order
  const currentSoVersion = Number(existing.headerRow.version);
  if (currentSoVersion !== body.expectedVersion) {
    throw conflictError(
      `Konflik versi pada Sales Order #${soId}: expectedVersion=${body.expectedVersion}, versi saat ini=${currentSoVersion}.`,
      "VERSION_CONFLICT",
    );
  }

  // 3. Wajib berstatus PENDING_APPROVAL (tolak jika sudah CANCELLED, DRAFT, CONFIRMED, dst.)
  if (existing.headerRow.order_status !== "PENDING_APPROVAL") {
    throw unprocessableError(
      `Otorisasi diskon tidak dapat diproses karena status Sales Order saat ini adalah ${existing.headerRow.order_status} (wajib PENDING_APPROVAL).`,
      "INVALID_ORDER_STATUS_FOR_APPROVAL",
    );
  }

  if (
    !existing.discountAuthRow ||
    existing.discountAuthRow.auth_status !== "PENDING"
  ) {
    throw unprocessableError(
      `Sales Order #${soId} tidak memiliki pengajuan otorisasi diskon berstatus PENDING.`,
      "DISCOUNT_APPROVAL_NOT_PENDING",
    );
  }

  const beforeDto = mapSalesOrderAggregateToDto(existing);
  const headerPatch =
    body.decision === "REJECTED" ? { order_status: "CANCELLED" } : {};

  // Kunci terlebih dahulu baris root sales_orders (version + 1)
  const updatedHeader = await updateSalesOrderHeaderWithVersion(
    soId,
    body.expectedVersion,
    headerPatch,
  );
  if (!updatedHeader) {
    throw conflictError(
      `Konflik versi paralel pada Sales Order #${soId}. Silakan muat ulang data terbaru.`,
      "VERSION_CONFLICT",
    );
  }

  const updatedDiscountAuth = await updateDiscountAuthorizationDecisionRow({
    soId,
    currentVersion: Number(existing.discountAuthRow.version),
    decision: body.decision,
    authorizedBy: actor.userId,
    authorizedAt: new Date().toISOString(),
  });

  if (!updatedDiscountAuth) {
    throw conflictError(
      `Pengajuan otorisasi diskon pada Sales Order #${soId} telah diproses oleh transaksi lain.`,
      "VERSION_CONFLICT",
    );
  }

  const afterDto = mapSalesOrderAggregateToDto({
    ...existing,
    headerRow: updatedHeader,
    discountAuthRow: updatedDiscountAuth,
  });

  await appendAuditLog({
    actor,
    action:
      body.decision === "APPROVED"
        ? "SALES_ORDER_DISCOUNT_APPROVED"
        : "SALES_ORDER_DISCOUNT_REJECTED",
    entityType: "sales_orders",
    entityId: afterDto.soId,
    before: beforeDto,
    after: afterDto,
    metadata: {
      idempotencyKey,
      expectedVersion: body.expectedVersion,
      newVersion: afterDto.version,
      decision: body.decision,
      notes: body.notes ?? null,
    },
  });

  return afterDto;
}

/**
 * Keputusan persetujuan kredit oleh `MANAGER_APPROVER`
 * (`POST /api/revenue/sales-orders/[soId]/credit-approval`).
 *
 * @param {unknown} rawSoId
 * @param {unknown} rawBody
 * @param {{ userId: string, role: string }} actor
 * @param {string | null} [idempotencyKey]
 */
export async function decideCreditApproval(
  rawSoId,
  rawBody,
  actor,
  idempotencyKey = null,
) {
  const soId = validateBigIntPathParam(rawSoId, "soId");
  const body = validateWithSchema(creditApprovalBodySchema, rawBody);

  const existing = await findSalesOrderAggregateById(soId);
  if (!existing) {
    throw notFoundError(
      `Sales Order dengan ID ${soId} tidak ditemukan.`,
      "SALES_ORDER_NOT_FOUND",
    );
  }

  // 1. Invariant Non-Negotiable #1: Separation of Duties (notCreator -> 403 SOD_VIOLATION)
  assertNotCreator(actor, existing.headerRow.created_by, "Sales Order");

  // 2. Optimistic locking pada versi root Sales Order
  const currentSoVersion = Number(existing.headerRow.version);
  if (currentSoVersion !== body.expectedVersion) {
    throw conflictError(
      `Konflik versi pada Sales Order #${soId}: expectedVersion=${body.expectedVersion}, versi saat ini=${currentSoVersion}.`,
      "VERSION_CONFLICT",
    );
  }

  // 3. Wajib berstatus PENDING_APPROVAL (tolak jika sudah CANCELLED, DRAFT, CONFIRMED, dst.)
  if (existing.headerRow.order_status !== "PENDING_APPROVAL") {
    throw unprocessableError(
      `Persetujuan kredit tidak dapat diproses karena status Sales Order saat ini adalah ${existing.headerRow.order_status} (wajib PENDING_APPROVAL).`,
      "INVALID_ORDER_STATUS_FOR_APPROVAL",
    );
  }

  if (
    !existing.creditApprovalRow ||
    existing.creditApprovalRow.decision !== "PENDING" ||
    existing.headerRow.credit_status !== "PENDING"
  ) {
    throw unprocessableError(
      `Sales Order #${soId} tidak memiliki pengajuan persetujuan kredit berstatus PENDING.`,
      "CREDIT_APPROVAL_NOT_PENDING",
    );
  }

  const beforeDto = mapSalesOrderAggregateToDto(existing);
  const headerPatch =
    body.decision === "APPROVED"
      ? { credit_status: "APPROVED" }
      : { credit_status: "REJECTED", order_status: "CANCELLED" };

  // Kunci terlebih dahulu baris root sales_orders (version + 1)
  const updatedHeader = await updateSalesOrderHeaderWithVersion(
    soId,
    body.expectedVersion,
    headerPatch,
  );
  if (!updatedHeader) {
    throw conflictError(
      `Konflik versi paralel pada Sales Order #${soId}. Silakan muat ulang data terbaru.`,
      "VERSION_CONFLICT",
    );
  }

  const updatedCreditApproval = await updateCreditApprovalDecisionRow({
    soId,
    currentVersion: Number(existing.creditApprovalRow.version),
    decision: body.decision,
    reviewedBy: actor.userId,
    reviewDatetime: new Date().toISOString(),
    notes: body.notes ?? null,
  });

  if (!updatedCreditApproval) {
    throw conflictError(
      `Pengajuan persetujuan kredit pada Sales Order #${soId} telah diproses oleh transaksi lain.`,
      "VERSION_CONFLICT",
    );
  }

  const afterDto = mapSalesOrderAggregateToDto({
    ...existing,
    headerRow: updatedHeader,
    creditApprovalRow: updatedCreditApproval,
  });

  await appendAuditLog({
    actor,
    action:
      body.decision === "APPROVED"
        ? "SALES_ORDER_CREDIT_APPROVED"
        : "SALES_ORDER_CREDIT_REJECTED",
    entityType: "sales_orders",
    entityId: afterDto.soId,
    before: beforeDto,
    after: afterDto,
    metadata: {
      idempotencyKey,
      expectedVersion: body.expectedVersion,
      newVersion: afterDto.version,
      decision: body.decision,
      notes: body.notes ?? null,
    },
  });

  return afterDto;
}

/**
 * Konfirmasi Sales Order & Reservasi Stok (`POST /api/revenue/sales-orders/[soId]/confirm`).
 * Hanya diizinkan apabila:
 * - `order_status` saat ini `DRAFT` atau `PENDING_APPROVAL`
 * - Otorisasi diskon tidak diperlukan atau sudah `APPROVED`
 * - Status kredit `APPROVED` atau `NOT_REQUIRED` (dan record creditApproval jika ada sudah `APPROVED`)
 *
 * @param {unknown} rawSoId
 * @param {unknown} rawBody
 * @param {{ userId: string, role: string }} actor
 * @param {string | null} [idempotencyKey]
 */
export async function confirmSalesOrder(
  rawSoId,
  rawBody,
  actor,
  idempotencyKey = null,
) {
  const soId = validateBigIntPathParam(rawSoId, "soId");
  const body = validateWithSchema(confirmSalesOrderBodySchema, rawBody);

  const existing = await findSalesOrderAggregateById(soId);
  if (!existing) {
    throw notFoundError(
      `Sales Order dengan ID ${soId} tidak ditemukan.`,
      "SALES_ORDER_NOT_FOUND",
    );
  }

  const currentSoVersion = Number(existing.headerRow.version);
  if (currentSoVersion !== body.expectedVersion) {
    throw conflictError(
      `Konflik versi pada Sales Order #${soId}: expectedVersion=${body.expectedVersion}, versi saat ini=${currentSoVersion}.`,
      "VERSION_CONFLICT",
    );
  }

  const currentOrderStatus = existing.headerRow.order_status;
  if (
    currentOrderStatus !== "DRAFT" &&
    currentOrderStatus !== "PENDING_APPROVAL"
  ) {
    throw unprocessableError(
      `Sales Order #${soId} tidak dapat dikonfirmasi dari status ${currentOrderStatus}.`,
      "INVALID_ORDER_STATUS_TRANSITION",
    );
  }

  if (existing.customerRow && existing.customerRow.customer_status !== "ACTIVE") {
    throw unprocessableError(
      `Sales Order tidak dapat dikonfirmasi karena status customer saat ini adalah ${existing.customerRow.customer_status}.`,
      "CUSTOMER_NOT_ACTIVE",
    );
  }

  // Gerbang 1: Otorisasi diskon wajib sudah APPROVED bila ada
  if (
    existing.discountAuthRow &&
    existing.discountAuthRow.auth_status !== "APPROVED"
  ) {
    throw unprocessableError(
      `Sales Order #${soId} belum dapat dikonfirmasi karena otorisasi diskon masih berstatus ${existing.discountAuthRow.auth_status}.`,
      "DISCOUNT_APPROVAL_REQUIRED",
    );
  }

  // Gerbang 2: Status kredit wajib APPROVED atau NOT_REQUIRED
  const currentCreditStatus = existing.headerRow.credit_status;
  const creditGateCleared =
    (currentCreditStatus === "APPROVED" ||
      currentCreditStatus === "NOT_REQUIRED") &&
    (!existing.creditApprovalRow ||
      existing.creditApprovalRow.decision === "APPROVED");

  if (!creditGateCleared) {
    throw unprocessableError(
      `Sales Order #${soId} belum dapat dikonfirmasi karena status kredit adalah ${currentCreditStatus}.`,
      "CREDIT_APPROVAL_REQUIRED",
    );
  }

  const reservationItems = existing.itemRows.map((row) => ({
    productId: Number(row.product_id),
    quantity: Number(row.quantity),
  }));

  // Reservasi stok atomik melalui inventory.bridge.js (melempar 422 INSUFFICIENT_STOCK bila kurang)
  const reservationResult = await reserveStock({
    soId,
    items: reservationItems,
    actor,
  });

  let updatedHeader;
  try {
    updatedHeader = await updateSalesOrderHeaderWithVersion(
      soId,
      body.expectedVersion,
      { order_status: "CONFIRMED" },
    );
  } catch (dbErr) {
    await releaseStockReservation({ soId, items: reservationItems, actor });
    throw dbErr;
  }

  if (!updatedHeader) {
    await releaseStockReservation({ soId, items: reservationItems, actor });
    throw conflictError(
      `Konflik versi paralel saat mengonfirmasi Sales Order #${soId}. Reservasi stok telah dibatalkan.`,
      "VERSION_CONFLICT",
    );
  }

  const beforeDto = mapSalesOrderAggregateToDto(existing);
  const afterDto = mapSalesOrderAggregateToDto({
    ...existing,
    headerRow: updatedHeader,
  });

  await appendAuditLog({
    actor,
    action: "SALES_ORDER_CONFIRMED",
    entityType: "sales_orders",
    entityId: afterDto.soId,
    before: beforeDto,
    after: afterDto,
    metadata: {
      idempotencyKey,
      expectedVersion: body.expectedVersion,
      newVersion: afterDto.version,
      reservations: reservationResult,
    },
  });

  return afterDto;
}

const VERIFIABLE_SO_STATUSES = new Set(["CONFIRMED", "PARTIALLY_DELIVERED"]);

/**
 * Memverifikasi ketersediaan stok gudang untuk seluruh sisa item pada Sales Order
 * berstatus `CONFIRMED` atau `PARTIALLY_DELIVERED`, serta mencatat log verifikasi ke `public.stock_checks`
 * (`POST /api/revenue/sales-orders/[soId]/verify-stock`).
 *
 * @param {unknown} rawSoId
 * @param {unknown} rawBody
 * @param {{ userId: string, role: string }} actor
 * @param {string | null} [idempotencyKey]
 */
export async function verifySalesOrderStock(
  rawSoId,
  rawBody,
  actor,
  idempotencyKey = null,
) {
  const soId = validateBigIntPathParam(rawSoId, "id");
  const body = validateWithSchema(verifySalesOrderStockBodySchema, rawBody ?? {});

  const soContext = await findSalesOrderShipmentContext(soId);
  if (!soContext) {
    throw notFoundError(
      `Sales Order dengan ID ${soId} tidak ditemukan.`,
      "SALES_ORDER_NOT_FOUND",
    );
  }

  const currentStatus = soContext.soRow.order_status;
  if (!VERIFIABLE_SO_STATUSES.has(currentStatus)) {
    throw conflictError(
      `Verifikasi stok pengiriman hanya diizinkan pada Sales Order berstatus CONFIRMED atau PARTIALLY_DELIVERED (status saat ini: ${currentStatus}).`,
      "INVALID_SO_STATUS",
    );
  }

  /** @type {Map<number, number>} */
  const shippedByProduct = new Map();
  for (const shipped of soContext.shippedDetails) {
    const pid = Number(shipped.product_id);
    shippedByProduct.set(
      pid,
      (shippedByProduct.get(pid) ?? 0) + Number(shipped.qty_shipped),
    );
  }

  const itemsToVerify = soContext.soDetailRows.map((row) => {
    const productId = Number(row.product_id);
    const orderedQty = Number(row.quantity);
    const alreadyShippedQty = shippedByProduct.get(productId) ?? 0;
    const remainingQty = Math.max(0, orderedQty - alreadyShippedQty);

    return {
      salesOrderItemId: Number(row.so_detail_id),
      productId,
      orderedQty,
      alreadyShippedQty,
      remainingQty,
    };
  });

  const verificationItems = await verifyDispatchableStock(itemsToVerify);
  const allSufficient = verificationItems.every((item) => item.isSufficient);

  // Catat log verifikasi ke tabel public.stock_checks
  const insertedChecks = await insertStockCheckRows(
    buildStockCheckInsertRows(soId, verificationItems, actor.userId),
  );

  const verifiedAt = new Date().toISOString();
  const responseDto = {
    salesOrderId: Number(soContext.soRow.so_id),
    soId: Number(soContext.soRow.so_id),
    soNumber: soContext.soRow.so_number,
    orderStatus: currentStatus,
    warehouseId: body.warehouseId ?? null,
    verifiedByUserId: actor.userId,
    verifiedAt,
    allSufficient,
    stockCheckIds: insertedChecks.map((row) => Number(row.check_id)),
    items: verificationItems.map((item) => ({
      salesOrderItemId: item.salesOrderItemId,
      productId: item.productId,
      sku: item.sku,
      orderedQty: item.orderedQty,
      alreadyShippedQty: item.alreadyShippedQty,
      remainingQty: item.remainingQty,
      availableStock: item.availableStock,
      isSufficient: item.isSufficient,
      shortageQty: item.shortageQty,
      availabilityResult: item.availabilityResult,
    })),
  };

  await appendAuditLog({
    actor,
    action: "SALES_ORDER_STOCK_VERIFIED",
    entityType: "sales_orders",
    entityId: responseDto.salesOrderId,
    before: null,
    after: responseDto,
    metadata: {
      idempotencyKey,
      allSufficient,
      notes: body.notes ?? null,
    },
  });

  return responseDto;
}
