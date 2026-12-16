/**
 * Core Bridge #4: Inventory Bridge (`inventory.bridge.js`)
 * Mengelola cek stok tersedia (eksklusi qty_reserved & qty_held), reservasi SO,
 * verifikasi stok sisa SO terkonfirmasi (`verifyDispatchableStock`),
 * pencatatan Stock_Movement keluar (`OUT`) & deduksi stok saat DO dibuat beserta
 * rincian item yang kurang (`409 INSUFFICIENT_STOCK`) & rollback atomik,
 * serta penerimaan/karantina retur penjualan.
 */

import {
  conflictError,
  serviceUnavailableError,
  unprocessableError,
} from "../lib/errors.js";

export const RETURN_ITEM_CLASSIFICATIONS = Object.freeze({
  GOOD_RESELLABLE: "GOOD_RESELLABLE",
  DAMAGED: "DAMAGED",
  EXPIRED: "EXPIRED",
  SCRAP: "SCRAP",
});

const DEFAULT_STUB_PRODUCTS = [
  {
    productId: 1,
    sku: "PRD-FC1L",
    productName: "Ultra Milk Full Cream 1L",
    packSpec: "12 × 1L Aseptik",
    unit: "karton",
    unitCostMinor: 5400000, // HPP Rp54.000,00 / karton
    sellingPriceMinor: 14400000, // Harga Jual Rp144.000,00 / karton
    qtyOnHand: 500,
    qtyReserved: 0,
    qtyHeld: 0,
  },
  {
    productId: 2,
    sku: "PRD-COK250",
    productName: "Ultra Milk Cokelat 250ml",
    packSpec: "24 × 250ml Aseptik",
    unit: "karton",
    unitCostMinor: 4850000, // HPP Rp48.500,00 / karton
    sellingPriceMinor: 9600000, // Harga Jual Rp96.000,00 / karton
    qtyOnHand: 450,
    qtyReserved: 0,
    qtyHeld: 0,
  },
  {
    productId: 3,
    sku: "PRD-KI250",
    productName: "Sari Kacang Ijo 250ml",
    packSpec: "24 × 250ml Aseptik",
    unit: "karton",
    unitCostMinor: 3950000, // HPP Rp39.500,00 / karton
    sellingPriceMinor: 8400000, // Harga Jual Rp84.000,00 / karton
    qtyOnHand: 400,
    qtyReserved: 10,
    qtyHeld: 5,
  },
  {
    productId: 4,
    sku: "PRD-TK300",
    productName: "Teh Kotak Jasmine 300ml",
    packSpec: "24 × 300ml Aseptik",
    unit: "karton",
    unitCostMinor: 3600000, // HPP Rp36.000,00 / karton
    sellingPriceMinor: 7200000, // Harga Jual Rp72.000,00 / karton
    qtyOnHand: 600,
    qtyReserved: 0,
    qtyHeld: 0,
  },
];

export const REVENUE_WAREHOUSES = Object.freeze([
  Object.freeze({
    warehouseId: "WH-CMH",
    warehouseCode: "WH-CMH",
    warehouseName: "Gudang Jadi Cimahi",
    region: "Jawa Barat",
  }),
  Object.freeze({
    warehouseId: "WH-BDG",
    warehouseCode: "WH-BDG",
    warehouseName: "Gudang Distribusi Bandung",
    region: "Jawa Barat",
  }),
  Object.freeze({
    warehouseId: "WH-SMG",
    warehouseCode: "WH-SMG",
    warehouseName: "Gudang Distribusi Semarang",
    region: "Jawa Tengah",
  }),
]);

const STUB_CATALOG_VERSION = "ultrajaya-v2";

function isStubMode() {
  return process.env.REVENUE_USE_CORE_STUBS === "true";
}

function assertStubModeConnected() {
  if (!isStubMode()) {
    throw serviceUnavailableError(
      "Inventory bridge Core belum disambungkan (aktifkan REVENUE_USE_CORE_STUBS=\"true\" saat mode isolasi).",
      "CORE_INVENTORY_BRIDGE_NOT_CONNECTED",
    );
  }
}

/**
 * @returns {Map<string, {
 *   productId: number,
 *   sku: string,
 *   productName: string,
 *   packSpec: string,
 *   unit: string,
 *   unitCostMinor: number,
 *   sellingPriceMinor: number,
 *   qtyOnHand: number,
 *   qtyReserved: number,
 *   qtyHeld: number
 * }>}
 */
function getInventoryStubStore() {
  if (
    !globalThis.__revenueInventoryStubStore ||
    globalThis.__revenueInventoryStubVersion !== STUB_CATALOG_VERSION
  ) {
    const initialMap = new Map();
    for (const item of DEFAULT_STUB_PRODUCTS) {
      initialMap.set(String(item.productId), { ...item });
    }
    globalThis.__revenueInventoryStubStore = initialMap;
    globalThis.__revenueInventoryStubVersion = STUB_CATALOG_VERSION;
  }
  return globalThis.__revenueInventoryStubStore;
}

/**
 * Mengembalikan daftar produk katalog Siklus Pendapatan beserta satuan, HPP, harga jual, dan stok tersedia.
 */
export function listRevenueProducts() {
  const store = getInventoryStubStore();
  return Array.from(store.values()).map((item) => ({
    productId: item.productId,
    sku: item.sku,
    productName: item.productName,
    packSpec: item.packSpec,
    unit: item.unit,
    hppMinor: item.unitCostMinor,
    unitCostMinor: item.unitCostMinor,
    sellingPriceMinor: item.sellingPriceMinor,
    unitPriceMinor: item.sellingPriceMinor,
    qtyOnHand: item.qtyOnHand,
    qtyReserved: item.qtyReserved,
    qtyHeld: item.qtyHeld,
    qtyAvailable: Math.max(0, item.qtyOnHand - item.qtyReserved - item.qtyHeld),
  }));
}

/**
 * Mengambil satu produk katalog berdasarkan `productId`.
 * @param {number | string} productId
 */
export function getRevenueProductById(productId) {
  const store = getInventoryStubStore();
  const record = store.get(String(productId));
  if (!record) return null;
  return {
    ...record,
    hppMinor: record.unitCostMinor,
    unitPriceMinor: record.sellingPriceMinor,
    qtyAvailable: Math.max(
      0,
      record.qtyOnHand - record.qtyReserved - record.qtyHeld,
    ),
  };
}

/**
 * Mengembalikan daftar master gudang pengiriman Siklus Pendapatan.
 */
export function listRevenueWarehouses() {
  return [...REVENUE_WAREHOUSES];
}

/**
 * @returns {{
 *   nextMovementId: number,
 *   movements: Map<number, Record<string, any>>
 * }}
 */
function getStockMovementsStubState() {
  if (!globalThis.__revenueStockMovementsStubState) {
    globalThis.__revenueStockMovementsStubState = {
      nextMovementId: 1,
      movements: new Map(),
    };
  }
  return globalThis.__revenueStockMovementsStubState;
}

function computeAvailableQty(record) {
  return Math.max(0, record.qtyOnHand - record.qtyReserved - record.qtyHeld);
}

/**
 * Menghitung stok gudang layak kirim untuk suatu SO terkonfirmasi yang sudah
 * memegang porsi reservasi hingga sebesar `remainingSoQty` (agar reservasi milik SO
 * tersebut tidak dikurangkan terhadap dirinya sendiri).
 */
function computeDispatchableQtyForOrder(record, remainingSoQty) {
  const ownReserved = Math.min(
    record.qtyReserved,
    Math.max(0, Number(remainingSoQty ?? 0)),
  );
  const otherReserved = Math.max(0, record.qtyReserved - ownReserved);
  return Math.max(0, record.qtyOnHand - record.qtyHeld - otherReserved);
}

/**
 * Mengecek ketersediaan stok bebas untuk daftar item SO baru [{ productId, quantity }].
 * Rumus kanonik: qtyAvailable = qtyOnHand - qtyReserved - qtyHeld.
 * @param {Array<{ productId: number | string, quantity: number }>} items
 */
export async function checkStockAvailability(items) {
  assertStubModeConnected();
  const store = getInventoryStubStore();

  return items.map(({ productId, quantity }) => {
    const key = String(productId);
    const record = store.get(key);
    const requestedQty = Number(quantity);

    if (!record) {
      return {
        productId: Number(productId),
        exists: false,
        qtySystem: 0,
        qtyReserved: 0,
        qtyHeld: 0,
        qtyAvailable: 0,
        requestedQty,
        availabilityResult: "OUT_OF_STOCK",
      };
    }

    const qtyAvailable = computeAvailableQty(record);
    /** @type {"AVAILABLE" | "PARTIAL" | "OUT_OF_STOCK"} */
    let availabilityResult = "OUT_OF_STOCK";
    if (qtyAvailable >= requestedQty && requestedQty > 0) {
      availabilityResult = "AVAILABLE";
    } else if (qtyAvailable > 0) {
      availabilityResult = "PARTIAL";
    }

    return {
      productId: record.productId,
      sku: record.sku,
      exists: true,
      qtySystem: record.qtyOnHand,
      qtyReserved: record.qtyReserved,
      qtyHeld: record.qtyHeld,
      qtyAvailable,
      requestedQty,
      availabilityResult,
    };
  });
}

/**
 * Memverifikasi ketersediaan stok siap kirim untuk sisa item pada SO berstatus
 * `CONFIRMED` atau `PARTIALLY_DELIVERED` (`POST /api/revenue/sales-orders/[id]/verify-stock`).
 *
 * @param {Array<{
 *   salesOrderItemId: number,
 *   productId: number,
 *   orderedQty: number,
 *   alreadyShippedQty: number,
 *   remainingQty: number
 * }>} items
 */
export async function verifyDispatchableStock(items) {
  assertStubModeConnected();
  const store = getInventoryStubStore();

  return items.map((item) => {
    const record = store.get(String(item.productId));
    const qtySystem = record ? record.qtyOnHand : 0;
    const qtyHeld = record ? record.qtyHeld : 0;
    const availableStock = record
      ? computeDispatchableQtyForOrder(record, item.remainingQty)
      : 0;

    const isSufficient =
      item.remainingQty <= 0 ? true : availableStock >= item.remainingQty;
    const shortageQty =
      item.remainingQty <= 0
        ? 0
        : Math.max(0, item.remainingQty - availableStock);

    /** @type {"AVAILABLE" | "PARTIAL" | "OUT_OF_STOCK"} */
    let availabilityResult = "OUT_OF_STOCK";
    if (isSufficient) {
      availabilityResult = "AVAILABLE";
    } else if (availableStock > 0) {
      availabilityResult = "PARTIAL";
    }

    return {
      salesOrderItemId: item.salesOrderItemId,
      productId: item.productId,
      sku: record?.sku ?? null,
      productName: record?.productName ?? null,
      orderedQty: item.orderedQty,
      alreadyShippedQty: item.alreadyShippedQty,
      remainingQty: item.remainingQty,
      availableStock,
      qtySystem,
      qtyHeld,
      isSufficient,
      shortageQty,
      availabilityResult,
    };
  });
}

/**
 * Melakukan reservasi stok secara atomik untuk Sales Order.
 */
export async function reserveStock({ soId, items }) {
  assertStubModeConnected();
  const store = getInventoryStubStore();

  for (const line of items) {
    const record = store.get(String(line.productId));
    if (!record) {
      throw unprocessableError(
        `Produk #${line.productId} tidak ditemukan di katalog inventori.`,
        "PRODUCT_NOT_FOUND",
      );
    }
    const available = computeAvailableQty(record);
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) {
      throw unprocessableError(
        `Kuantitas reservasi produk #${line.productId} harus bilangan bulat positif.`,
        "INVALID_RESERVATION_QTY",
      );
    }
    if (available < line.quantity) {
      throw unprocessableError(
        `Stok tersedia produk #${line.productId} tidak mencukupi untuk SO #${soId} (tersedia: ${available}, diminta: ${line.quantity}).`,
        "INSUFFICIENT_STOCK",
      );
    }
  }

  return items.map((line) => {
    const record = /** @type {any} */ (store.get(String(line.productId)));
    record.qtyReserved += line.quantity;
    return {
      productId: record.productId,
      reservedQty: line.quantity,
      qtyAvailableAfter: computeAvailableQty(record),
    };
  });
}

/**
 * Melepaskan reservasi stok saat Sales Order dibatalkan.
 */
export async function releaseStockReservation({ items }) {
  assertStubModeConnected();
  const store = getInventoryStubStore();

  return items.map((line) => {
    const record = store.get(String(line.productId));
    if (!record) {
      throw unprocessableError(
        `Produk #${line.productId} tidak ditemukan saat pelepasan reservasi.`,
        "PRODUCT_NOT_FOUND",
      );
    }
    record.qtyReserved = Math.max(0, record.qtyReserved - line.quantity);
    return {
      productId: record.productId,
      qtyReservedAfter: record.qtyReserved,
      qtyAvailableAfter: computeAvailableQty(record),
    };
  });
}

/**
 * Mengurangi stok fisik (`qtyOnHand`) & reservasi (`qtyReserved`), serta mencatat `Stock_Movement` keluar (`OUT`)
 * secara atomik ketika Delivery Order diterbitkan.
 * Melempar `409 INSUFFICIENT_STOCK` lengkap dengan rincian seluruh item yang kurang apabila stok tidak mencukupi.
 *
 * @param {{
 *   doId?: number | string | null,
 *   doNumber?: string | null,
 *   soId: number | string,
 *   warehouseId?: number | string | null,
 *   items: Array<{ productId: number | string, qtyShipped: number, remainingSoQty?: number }>,
 *   actor: { userId: string }
 * }} params
 */
export async function deductStockOnDispatch({
  doId = null,
  doNumber = null,
  soId,
  warehouseId = null,
  items,
  actor,
}) {
  assertStubModeConnected();
  const store = getInventoryStubStore();
  const movementState = getStockMovementsStubState();

  // Fase 1: Kumpulkan seluruh item yang stoknya kurang sebelum melakukan mutasi apa pun
  const shortages = [];
  for (const line of items) {
    const record = store.get(String(line.productId));
    const availableStock = record
      ? computeDispatchableQtyForOrder(
          record,
          line.remainingSoQty ?? line.qtyShipped,
        )
      : 0;

    if (!record || availableStock < line.qtyShipped) {
      shortages.push({
        productId: Number(line.productId),
        sku: record?.sku ?? null,
        requestedQty: line.qtyShipped,
        availableStock,
        shortageQty: line.qtyShipped - availableStock,
      });
    }
  }

  if (shortages.length > 0) {
    const summaryText = shortages
      .map(
        (s) =>
          `produk #${s.productId}${s.sku ? ` (${s.sku})` : ""} [diminta: ${s.requestedQty}, tersedia: ${s.availableStock}, kurang: ${s.shortageQty}]`,
      )
      .join("; ");

    throw conflictError(
      `Stok gudang tidak mencukupi untuk pengiriman: ${summaryText}.`,
      "INSUFFICIENT_STOCK",
      {
        items: shortages.map(
          (s) =>
            `Produk #${s.productId}${s.sku ? ` (${s.sku})` : ""}: diminta ${s.requestedQty}, tersedia ${s.availableStock}, kurang ${s.shortageQty}.`,
        ),
      },
    );
  }

  // Fase 2: Deduksi stok & catat Stock_Movement bertipe OUT secara atomik
  const nowIso = new Date().toISOString();
  return items.map((line) => {
    const record = /** @type {any} */ (store.get(String(line.productId)));
    const qtyOnHandBefore = record.qtyOnHand;
    const qtyReservedBefore = record.qtyReserved;

    record.qtyOnHand -= line.qtyShipped;
    record.qtyReserved = Math.max(0, record.qtyReserved - line.qtyShipped);

    const movementId = movementState.nextMovementId++;
    const movementCode = `SM-OUT-${String(movementId).padStart(6, "0")}`;

    const movementRecord = {
      movementId,
      movementCode,
      movementType: "OUT",
      referenceType: "DELIVERY_ORDER",
      doId: doId !== null && doId !== undefined ? Number(doId) : null,
      doNumber: doNumber ?? null,
      soId: Number(soId),
      warehouseId: warehouseId !== null && warehouseId !== undefined ? String(warehouseId) : null,
      productId: record.productId,
      sku: record.sku,
      quantity: line.qtyShipped,
      qtyShipped: line.qtyShipped,
      unitCostMinor: record.unitCostMinor,
      qtyOnHandBefore,
      qtyOnHandAfter: record.qtyOnHand,
      qtyReservedBefore,
      qtyReservedAfter: record.qtyReserved,
      qtyAvailableAfter: computeAvailableQty(record),
      createdByUserId: actor?.userId ?? null,
      createdAt: nowIso,
    };

    movementState.movements.set(movementId, movementRecord);
    return structuredClone(movementRecord);
  });
}

/**
 * Mengikat `doId`, `doNumber`, dan opsional `persistedMovementIds` dari DB ke entri `Stock_Movement`.
 * @param {number[]} localMovementIds
 * @param {{ doId: number | string, doNumber: string }} doRef
 */
export async function bindStockMovementsToDeliveryOrder(
  localMovementIds,
  { doId, doNumber },
) {
  assertStubModeConnected();
  const movementState = getStockMovementsStubState();
  const resolvedDoId = Number(doId);
  const updated = [];

  for (const id of localMovementIds ?? []) {
    const rec = movementState.movements.get(Number(id));
    if (rec) {
      rec.doId = resolvedDoId;
      rec.doNumber = String(doNumber);
      updated.push(structuredClone(rec));
    }
  }

  return updated;
}

/**
 * Membatalkan (rollback penuh) deduksi stok & menghapus entri `Stock_Movement`
 * apabila transaksi database pembuatan DO mengalami kegagalan.
 * @param {number[]} movementIds
 */
export async function rollbackStockDispatch(movementIds) {
  if (!isStubMode()) return;
  const store = getInventoryStubStore();
  const movementState = getStockMovementsStubState();

  for (const id of movementIds ?? []) {
    const mov = movementState.movements.get(Number(id));
    if (!mov) continue;

    const record = store.get(String(mov.productId));
    if (record) {
      record.qtyOnHand += mov.quantity;
      record.qtyReserved = mov.qtyReservedBefore;
    }

    movementState.movements.delete(Number(id));
  }
}

/**
 * Mengambil peta daftar `Stock_Movement` berdasarkan kumpulan `doId` secara batch (O(1)).
 * @param {Array<number | string>} doIds
 * @returns {Promise<Map<string, Array<Record<string, any>>>>}
 */
export async function listStockMovementsByDoIds(doIds) {
  assertStubModeConnected();
  const targetSet = new Set((doIds ?? []).map((id) => String(id)));
  /** @type {Map<string, Array<Record<string, any>>>>} */
  const grouped = new Map();
  if (targetSet.size === 0) return grouped;

  const movementState = getStockMovementsStubState();
  for (const mov of movementState.movements.values()) {
    if (mov.doId === null || mov.doId === undefined) continue;
    const key = String(mov.doId);
    if (!targetSet.has(key)) continue;
    const bucket = grouped.get(key) ?? [];
    bucket.push(structuredClone(mov));
    grouped.set(key, bucket);
  }

  return grouped;
}

/**
 * Memproses hasil inspeksi QC retur penjualan.
 */
export async function quarantineOrRestockReturn({ items }) {
  assertStubModeConnected();
  const store = getInventoryStubStore();

  for (const line of items) {
    if (!RETURN_ITEM_CLASSIFICATIONS[line.itemClassification]) {
      throw unprocessableError(
        `Klasifikasi item retur "${line.itemClassification}" tidak dikenali.`,
        "INVALID_ITEM_CLASSIFICATION",
      );
    }
    if (!store.has(String(line.productId))) {
      throw unprocessableError(
        `Produk #${line.productId} tidak ditemukan saat pemrosesan retur.`,
        "PRODUCT_NOT_FOUND",
      );
    }
  }

  return items.map((line) => {
    const record = /** @type {any} */ (store.get(String(line.productId)));
    record.qtyOnHand += line.quantity;

    const quarantined =
      line.itemClassification !== RETURN_ITEM_CLASSIFICATIONS.GOOD_RESELLABLE;
    if (quarantined) {
      record.qtyHeld += line.quantity;
    }

    return {
      productId: record.productId,
      quantity: line.quantity,
      itemClassification: line.itemClassification,
      quarantined,
      qtyOnHandAfter: record.qtyOnHand,
      qtyHeldAfter: record.qtyHeld,
      qtyAvailableAfter: computeAvailableQty(record),
    };
  });
}

/**
 * Helper khusus pengujian saat mode isolasi untuk mengisi/mereset stok stub.
 */
export function seedStubInventory(products) {
  if (!isStubMode()) return;
  const store = getInventoryStubStore();
  store.clear();
  for (const p of products) {
    store.set(String(p.productId), {
      productId: Number(p.productId),
      sku: p.sku ?? `PRD-${p.productId}`,
      productName: p.productName ?? `Produk #${p.productId}`,
      unitCostMinor: p.unitCostMinor ?? 0,
      qtyOnHand: p.qtyOnHand,
      qtyReserved: p.qtyReserved ?? 0,
      qtyHeld: p.qtyHeld ?? 0,
    });
  }
}
