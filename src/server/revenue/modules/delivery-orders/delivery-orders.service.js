/**
 * Business Service — Modul Delivery Orders & Signed DO (UC4)
 * Mengorkestrasi pengiriman parsial (partial shipment) dari SO terkonfirmasi,
 * validasi anti over-shipment (`400 OVER_SHIPMENT_NOT_ALLOWED`),
 * deduksi stok & pencatatan `Stock_Movement` keluar secara atomik (`409 INSUFFICIENT_STOCK` + rincian item),
 * alokasi armada `Carrier`, serta penguncian bukti `Signed DO` untuk 3-way matching Invoice.
 */

import { randomBytes } from "node:crypto";
import { appendAuditLog } from "../../core-bridge/audit.bridge.js";
import {
  bindStockMovementsToDeliveryOrder,
  deductStockOnDispatch,
  listStockMovementsByDoIds,
  rollbackStockDispatch,
} from "../../core-bridge/inventory.bridge.js";
import {
  addMinor,
  mulQtyMinor,
  numericStringToMinor,
} from "../../core-bridge/money.bridge.js";
import { getJakartaToday } from "../../lib/dates.js";
import {
  badRequestError,
  conflictError,
  notFoundError,
  unprocessableError,
} from "../../lib/errors.js";
import { decodeCursor, sliceCursorPage } from "../../lib/pagination.js";
import {
  validateBigIntPathParam,
  validateWithSchema,
} from "../../lib/validation.js";
import { mapDeliveryOrderToDto } from "./delivery-orders.mapper.js";
import {
  createDeliveryOrderAtomicTx,
  findDeliveryOrderById,
  findDeliveryOrdersPage,
  findPersistedStockMovementsByDoIds,
  findSalesOrderDetailMapBySoIds,
  findSalesOrderShipmentContext,
  getDoExtendedMetaOverlay,
  resolveOrEnsureCarrier,
  signDeliveryOrderAtomicTx,
} from "./delivery-orders.repository.js";
import {
  createDeliveryOrderBodySchema,
  listDeliveryOrdersQuerySchema,
  signDeliveryOrderBodySchema,
} from "./delivery-orders.schema.js";

/**
 * Status SO yang diizinkan untuk pembuatan Delivery Order baru (termasuk partial shipment).
 */
const SHIPPABLE_SO_STATUSES = new Set(["CONFIRMED", "PARTIALLY_DELIVERED"]);

function generateDeliveryOrderNumber(deliveryDate) {
  const compactDate = deliveryDate.replaceAll("-", "");
  const suffix = randomBytes(3).toString("hex").toUpperCase();
  return `DO-${compactDate}-${suffix}`;
}

/**
 * Menggabungkan pembacaan `Stock_Movement` dari tabel `public.revenue_stock_movements` (011)
 * dengan fallback in-memory `inventory.bridge.js`.
 * @param {Array<number | string>} doIds
 */
async function resolveStockMovementsMap(doIds) {
  const [persistedMap, bridgeMap] = await Promise.all([
    findPersistedStockMovementsByDoIds(doIds),
    listStockMovementsByDoIds(doIds),
  ]);

  if (!persistedMap) {
    return bridgeMap;
  }

  /** @type {Map<string, Array<Record<string, any>>>>} */
  const merged = new Map();
  for (const rawId of doIds) {
    const key = String(rawId);
    const dbList = persistedMap.get(key);
    merged.set(
      key,
      dbList && dbList.length > 0 ? dbList : (bridgeMap.get(key) ?? []),
    );
  }
  return merged;
}

/**
 * Mengambil daftar Delivery Orders terfilter & terpaginasi tanpa N+1 query
 * (`GET /api/revenue/delivery-orders`).
 * @param {URLSearchParams} searchParams
 */
export async function listDeliveryOrders(searchParams) {
  const rawQuery = {
    salesOrderId:
      searchParams.get("salesOrderId") ?? searchParams.get("soId") ?? undefined,
    customerId: searchParams.get("customerId") ?? undefined,
    status: searchParams.get("status") ?? undefined,
    page: searchParams.get("page") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
    cursor: searchParams.get("cursor") ?? undefined,
  };

  const query = validateWithSchema(listDeliveryOrdersQuerySchema, rawQuery);
  const afterDoId = decodeCursor(query.cursor);

  const { rows, total } = await findDeliveryOrdersPage({
    salesOrderId: query.salesOrderId,
    customerId: query.customerId,
    status: query.status,
    page: query.page,
    limit: query.limit,
    afterDoId,
  });

  const { pageRows, nextCursor } = sliceCursorPage(
    rows,
    query.limit,
    (row) => row.do_id,
  );

  const soIds = pageRows.map((row) => row.so_id);
  const doIds = pageRows.map((row) => row.do_id);

  const [soDetailMaps, movementsMap] = await Promise.all([
    findSalesOrderDetailMapBySoIds(soIds),
    resolveStockMovementsMap(doIds),
  ]);

  const items = pageRows.map((doRow) =>
    mapDeliveryOrderToDto({
      doRow,
      soDetailByProductMap: soDetailMaps.get(String(doRow.so_id)),
      stockMovements: movementsMap.get(String(doRow.do_id)) ?? [],
      metaOverlay: getDoExtendedMetaOverlay(doRow.do_id),
      includeFullDetail: false,
    }),
  );

  return {
    items,
    total,
    nextCursor,
  };
}

/**
 * Mengambil detail lengkap satu Delivery Order beserta item, carrier, stockMovements, dan signedDo
 * (`GET /api/revenue/delivery-orders/[id]`).
 * @param {unknown} rawId
 */
export async function getDeliveryOrderDetail(rawId) {
  const doId = validateBigIntPathParam(rawId, "id");
  const doRow = await findDeliveryOrderById(doId);

  if (!doRow) {
    throw notFoundError(
      `Delivery Order dengan ID ${doId} tidak ditemukan.`,
      "DELIVERY_ORDER_NOT_FOUND",
    );
  }

  const [soDetailMaps, movementsMap] = await Promise.all([
    findSalesOrderDetailMapBySoIds([doRow.so_id]),
    resolveStockMovementsMap([doId]),
  ]);

  return mapDeliveryOrderToDto({
    doRow,
    soDetailByProductMap: soDetailMaps.get(String(doRow.so_id)),
    stockMovements: movementsMap.get(String(doId)) ?? [],
    metaOverlay: getDoExtendedMetaOverlay(doId),
    includeFullDetail: true,
  });
}

/**
 * Membuat Delivery Order baru secara atomik dengan dukungan Partial Shipment
 * (`POST /api/revenue/delivery-orders`).
 *
 * @param {unknown} rawBody
 * @param {{ userId: string, role: string }} actor
 * @param {string | null} [idempotencyKey]
 */
export async function createDeliveryOrder(
  rawBody,
  actor,
  idempotencyKey = null,
) {
  const input = validateWithSchema(createDeliveryOrderBodySchema, rawBody);
  const salesOrderId = /** @type {number} */ (
    input.salesOrderId ?? input.soId
  );

  // 1. Cek Sales Order (`404`) & status layak kirim (`CONFIRMED` / `PARTIALLY_DELIVERED` -> `409`)
  const soContext = await findSalesOrderShipmentContext(salesOrderId);
  if (!soContext) {
    throw notFoundError(
      `Sales Order dengan ID ${salesOrderId} tidak ditemukan.`,
      "SALES_ORDER_NOT_FOUND",
    );
  }

  const currentSoStatus = soContext.soRow.order_status;
  if (!SHIPPABLE_SO_STATUSES.has(currentSoStatus)) {
    throw conflictError(
      `Delivery Order hanya dapat diterbitkan dari Sales Order berstatus CONFIRMED atau PARTIALLY_DELIVERED (status saat ini: ${currentSoStatus}).`,
      "INVALID_SO_STATUS",
    );
  }

  const detailByDetailId = new Map();
  const detailByProductId = new Map();
  for (const row of soContext.soDetailRows) {
    const entry = {
      soDetailId: Number(row.so_detail_id),
      productId: Number(row.product_id),
      orderedQty: Number(row.quantity),
      unitPriceMinor: numericStringToMinor(row.unit_price, "unitPrice"),
    };
    detailByDetailId.set(entry.soDetailId, entry);
    detailByProductId.set(entry.productId, entry);
  }

  /** @type {Map<number, number>} */
  const alreadyShippedByProduct = new Map();
  for (const shipped of soContext.shippedDetails) {
    const pid = Number(shipped.product_id);
    alreadyShippedByProduct.set(
      pid,
      (alreadyShippedByProduct.get(pid) ?? 0) + Number(shipped.qty_shipped),
    );
  }

  // 2. Validasi anti over-shipment (`400 OVER_SHIPMENT_NOT_ALLOWED`)
  const resolvedProductIdCheck = new Set();
  const normalizedDispatchItems = input.items.map((reqItem, index) => {
    const targetDetailId = reqItem.salesOrderItemId ?? reqItem.soDetailId;
    const matchedByDetail =
      targetDetailId !== undefined
        ? detailByDetailId.get(targetDetailId)
        : undefined;
    const matchedByProduct =
      reqItem.productId !== undefined
        ? detailByProductId.get(reqItem.productId)
        : undefined;

    if (
      targetDetailId !== undefined &&
      reqItem.productId !== undefined &&
      matchedByDetail &&
      matchedByDetail.productId !== reqItem.productId
    ) {
      throw badRequestError(
        `Item ke-${index + 1}: salesOrderItemId ${targetDetailId} tidak sesuai dengan productId ${reqItem.productId} pada Sales Order #${salesOrderId}.`,
        "OVER_SHIPMENT_NOT_ALLOWED",
      );
    }

    const soDetail = matchedByDetail ?? matchedByProduct;
    if (!soDetail) {
      throw badRequestError(
        `Item ke-${index + 1} tidak terdaftar pada Sales Order #${salesOrderId}.`,
        "OVER_SHIPMENT_NOT_ALLOWED",
      );
    }

    if (resolvedProductIdCheck.has(soDetail.productId)) {
      throw badRequestError(
        `Produk #${soDetail.productId} dikirim berulang pada payload yang sama; gabungkan ke satu baris item.`,
        "OVER_SHIPMENT_NOT_ALLOWED",
      );
    }
    resolvedProductIdCheck.add(soDetail.productId);

    const alreadyShipped =
      alreadyShippedByProduct.get(soDetail.productId) ?? 0;
    const remainingQty = soDetail.orderedQty - alreadyShipped;

    if (reqItem.quantity > remainingQty) {
      throw badRequestError(
        `Over-shipment ditolak untuk produk #${soDetail.productId}: dipesan=${soDetail.orderedQty}, sudah dikirim=${alreadyShipped}, sisa=${remainingQty}, diminta=${reqItem.quantity}.`,
        "OVER_SHIPMENT_NOT_ALLOWED",
      );
    }

    return {
      soDetailId: soDetail.soDetailId,
      productId: soDetail.productId,
      qtyShipped: reqItem.quantity,
      remainingSoQty: remainingQty,
      unitPriceMinor: soDetail.unitPriceMinor,
      lineValueMinor: mulQtyMinor(soDetail.unitPriceMinor, reqItem.quantity),
    };
  });

  // Hitung nilai barang menggunakan BigInt (`money.bridge.js`) & status pengiriman SO berikutnya
  const loadAmountMinor = addMinor(
    ...normalizedDispatchItems.map((item) => item.lineValueMinor),
  );
  const totalOrderedQty = soContext.soDetailRows.reduce(
    (sum, r) => sum + Number(r.quantity),
    0,
  );
  const priorShippedQty = soContext.shippedDetails.reduce(
    (sum, r) => sum + Number(r.qty_shipped),
    0,
  );
  const currentShipmentQty = normalizedDispatchItems.reduce(
    (sum, r) => sum + r.qtyShipped,
    0,
  );
  const newSoStatus =
    priorShippedQty + currentShipmentQty >= totalOrderedQty
      ? "PROCESSING"
      : "PARTIALLY_DELIVERED";

  // 3. Resolusi Carrier sebelum menyentuh stok
  const resolvedCarrier = await resolveOrEnsureCarrier({
    carrierId: input.carrierId,
    carrier: input.carrier,
  });

  const deliveryDate = input.deliveryDate ?? getJakartaToday();
  const doNumber = input.doNumber ?? generateDeliveryOrderNumber(deliveryDate);

  // 4. Deduksi saldo stok via `inventory.bridge.js` (`409 INSUFFICIENT_STOCK` lengkap dengan rincian item)
  const createdMovements = await deductStockOnDispatch({
    doNumber,
    soId: salesOrderId,
    warehouseId: input.warehouseId ?? null,
    items: normalizedDispatchItems.map((item) => ({
      productId: item.productId,
      qtyShipped: item.qtyShipped,
      remainingSoQty: item.remainingSoQty,
    })),
    actor,
  });
  const localMovementIds = createdMovements.map((m) => m.movementId);
  const unitCostByProduct = new Map(
    createdMovements.map((m) => [Number(m.productId), m.unitCostMinor ?? 0]),
  );

  // 5. Persistensi atomik di PostgreSQL (rollback stok penuh jika DB gagal)
  let createdDoId;
  try {
    const txRes = await createDeliveryOrderAtomicTx({
      soId: salesOrderId,
      expectedSoVersion: Number(soContext.soRow.version),
      newSoStatus,
      doNumber,
      deliveryDate,
      actorUserId: actor.userId,
      warehouseId: input.warehouseId ?? null,
      notes: input.notes ?? null,
      items: normalizedDispatchItems.map((item) => ({
        ...item,
        unitCostMinor: unitCostByProduct.get(item.productId) ?? 0,
      })),
      loadAmountMinor,
      resolvedCarrier,
    });
    createdDoId = txRes.doId;
  } catch (txError) {
    await rollbackStockDispatch(localMovementIds);
    throw txError;
  }

  await bindStockMovementsToDeliveryOrder(localMovementIds, {
    doId: createdDoId,
    doNumber,
  });

  const detailDto = await getDeliveryOrderDetail(String(createdDoId));

  await appendAuditLog({
    actor,
    action: "DELIVERY_ORDER_DISPATCHED",
    entityType: "delivery_orders",
    entityId: detailDto.id,
    before: null,
    after: detailDto,
    metadata: {
      idempotencyKey,
      salesOrderId,
      newSoStatus,
      stockMovementIds: detailDto.stockMovementIds,
    },
  });

  return detailDto;
}

/**
 * Mengonfirmasi penerimaan barang bertanda tangan (`Signed DO`) sebagai prasyarat *3-way matching*
 * (`POST /api/revenue/delivery-orders/[id]/sign`).
 *
 * @param {unknown} rawId
 * @param {unknown} rawBody
 * @param {{ userId: string, role: string }} actor
 * @param {string | null} [idempotencyKey]
 */
export async function signDeliveryOrder(
  rawId,
  rawBody,
  actor,
  idempotencyKey = null,
) {
  const doId = validateBigIntPathParam(rawId, "id");
  const body = validateWithSchema(signDeliveryOrderBodySchema, rawBody);

  const existingRow = await findDeliveryOrderById(doId);
  if (!existingRow) {
    throw notFoundError(
      `Delivery Order dengan ID ${doId} tidak ditemukan.`,
      "DELIVERY_ORDER_NOT_FOUND",
    );
  }

  const currentVersion = Number(existingRow.version);
  if (
    body.expectedVersion !== undefined &&
    currentVersion !== body.expectedVersion
  ) {
    throw conflictError(
      `Konflik versi pada Delivery Order #${doId}: expectedVersion=${body.expectedVersion}, versi saat ini=${currentVersion}.`,
      "VERSION_CONFLICT",
    );
  }

  if (existingRow.delivery_status !== "IN_TRANSIT") {
    throw conflictError(
      `Delivery Order #${doId} tidak dapat ditandatangani karena berstatus ${existingRow.delivery_status} (wajib IN_TRANSIT).`,
      "INVALID_DO_STATUS",
    );
  }

  const receiverName = /** @type {string} */ (
    body.receiverName ?? body.signedByName
  );
  const proofUrl = /** @type {string} */ (
    body.proofUrl ?? body.signedDocumentRef ?? body.signedDoFile
  );
  const signedAtDateObj = body.signedAt ? new Date(body.signedAt) : new Date();
  const signedAtIso = signedAtDateObj.toISOString();

  const derivedJakartaDate = getJakartaToday(signedAtDateObj);
  const signedDoDate =
    body.signedDoDate ??
    (!body.signedAt && derivedJakartaDate < existingRow.delivery_date
      ? existingRow.delivery_date
      : derivedJakartaDate);

  if (signedDoDate < existingRow.delivery_date) {
    throw unprocessableError(
      `Tanggal tanda tangan (${signedDoDate}) tidak boleh lebih awal dari tanggal pengiriman (${existingRow.delivery_date}).`,
      "INVALID_SIGNED_DATE",
      {
        signedAt: [
          `Tanggal tanda tangan minimal sama dengan deliveryDate (${existingRow.delivery_date}).`,
        ],
      },
    );
  }

  const beforeDto = await getDeliveryOrderDetail(doId);

  await signDeliveryOrderAtomicTx({
    doId,
    currentDoVersion: currentVersion,
    expectedVersion: body.expectedVersion,
    soId: existingRow.so_id,
    receiverName,
    proofUrl,
    signedDoDate,
    signedAtIso,
    actorUserId: actor.userId,
    notes: body.notes ?? null,
  });

  const afterDto = await getDeliveryOrderDetail(doId);

  await appendAuditLog({
    actor,
    action: "DELIVERY_ORDER_SIGNED",
    entityType: "delivery_orders",
    entityId: afterDto.id,
    before: beforeDto,
    after: afterDto,
    metadata: {
      idempotencyKey,
      receiverName,
      proofUrl,
      signedAt: signedAtIso,
      soStatusAfter: afterDto.soStatus,
    },
  });

  return afterDto;
}
