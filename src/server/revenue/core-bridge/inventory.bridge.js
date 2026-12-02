/**
 * Core Bridge #4: Inventory Bridge (`inventory.bridge.js`)
 * Mengelola cek stok tersedia (eksklusi qty_reserved & qty_held), reservasi SO,
 * pengurangan stok saat DO dikirim, dan penerimaan/karantina retur penjualan.
 */

import { serviceUnavailableError, unprocessableError } from "../lib/errors.js";

export const RETURN_ITEM_CLASSIFICATIONS = Object.freeze({
  GOOD_RESELLABLE: "GOOD_RESELLABLE",
  DAMAGED: "DAMAGED",
  EXPIRED: "EXPIRED",
  SCRAP: "SCRAP",
});

const DEFAULT_STUB_PRODUCTS = [
  {
    productId: 1,
    sku: "PRD-0001",
    productName: "Produk Standar A",
    unitCostMinor: 7500000, // Rp75.000,00
    qtyOnHand: 500,
    qtyReserved: 0,
    qtyHeld: 0,
  },
  {
    productId: 2,
    sku: "PRD-0002",
    productName: "Produk Standar B",
    unitCostMinor: 12000000, // Rp120.000,00
    qtyOnHand: 250,
    qtyReserved: 0,
    qtyHeld: 0,
  },
  {
    productId: 3,
    sku: "PRD-0003",
    productName: "Produk Standar C",
    unitCostMinor: 35000000, // Rp350.000,00
    qtyOnHand: 100,
    qtyReserved: 10,
    qtyHeld: 5,
  },
];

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
 *   unitCostMinor: number,
 *   qtyOnHand: number,
 *   qtyReserved: number,
 *   qtyHeld: number
 * }>}
 */
function getInventoryStubStore() {
  if (!globalThis.__revenueInventoryStubStore) {
    const initialMap = new Map();
    for (const item of DEFAULT_STUB_PRODUCTS) {
      initialMap.set(String(item.productId), { ...item });
    }
    globalThis.__revenueInventoryStubStore = initialMap;
  }
  return globalThis.__revenueInventoryStubStore;
}

function computeAvailableQty(record) {
  return Math.max(0, record.qtyOnHand - record.qtyReserved - record.qtyHeld);
}

/**
 * Mengecek ketersediaan stok untuk daftar item [{ productId, quantity }].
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
 * Melakukan reservasi stok secara atomik untuk Sales Order.
 * @param {{
 *   soId: number | string,
 *   items: Array<{ productId: number | string, quantity: number }>,
 *   actor: { userId: string }
 * }} params
 */
export async function reserveStock({ soId, items }) {
  assertStubModeConnected();
  const store = getInventoryStubStore();

  // Fase 1: Validasi seluruh baris sebelum mutasi (atomik)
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

  // Fase 2: Terapkan reservasi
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
 * @param {{
 *   soId: number | string,
 *   items: Array<{ productId: number | string, quantity: number }>,
 *   actor: { userId: string }
 * }} params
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
 * Mengurangi stok fisik (qtyOnHand) dan reservasi (qtyReserved) saat Delivery Order dikirim.
 * @param {{
 *   doId: number | string,
 *   soId: number | string,
 *   items: Array<{ productId: number | string, qtyShipped: number }>,
 *   actor: { userId: string }
 * }} params
 */
export async function deductStockOnDispatch({ doId, items }) {
  assertStubModeConnected();
  const store = getInventoryStubStore();

  for (const line of items) {
    const record = store.get(String(line.productId));
    if (!record) {
      throw unprocessableError(
        `Produk #${line.productId} tidak ditemukan untuk pengiriman DO #${doId}.`,
        "PRODUCT_NOT_FOUND",
      );
    }
    if (record.qtyOnHand - record.qtyHeld < line.qtyShipped) {
      throw unprocessableError(
        `Stok fisik layak kirim untuk produk #${line.productId} tidak mencukupi.`,
        "INSUFFICIENT_PHYSICAL_STOCK",
      );
    }
  }

  return items.map((line) => {
    const record = /** @type {any} */ (store.get(String(line.productId)));
    record.qtyOnHand -= line.qtyShipped;
    record.qtyReserved = Math.max(0, record.qtyReserved - line.qtyShipped);
    return {
      productId: record.productId,
      qtyShipped: line.qtyShipped,
      unitCostMinor: record.unitCostMinor,
      qtyOnHandAfter: record.qtyOnHand,
      qtyAvailableAfter: computeAvailableQty(record),
    };
  });
}

/**
 * Memproses hasil inspeksi QC retur penjualan:
 * - GOOD_RESELLABLE -> masuk kembali ke qtyOnHand (siap dijual kembali)
 * - DAMAGED / EXPIRED / SCRAP -> masuk ke qtyOnHand sekaligus dikunci di qtyHeld (karantina)
 * @param {{
 *   returnId: number | string,
 *   items: Array<{
 *     productId: number | string,
 *     quantity: number,
 *     itemClassification: "GOOD_RESELLABLE" | "DAMAGED" | "EXPIRED" | "SCRAP"
 *   }>,
 *   actor: { userId: string }
 * }} params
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
 * @param {Array<{
 *   productId: number,
 *   sku?: string,
 *   productName?: string,
 *   unitCostMinor?: number,
 *   qtyOnHand: number,
 *   qtyReserved?: number,
 *   qtyHeld?: number
 * }>} products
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
