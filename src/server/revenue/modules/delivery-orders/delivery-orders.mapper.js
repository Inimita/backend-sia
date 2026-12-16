/**
 * Mapper Row DB (`delivery_orders`, `delivery_details`, `delivery_allocations`, `carriers`)
 * <-> DTO JSON API (camelCase + BigInt-safe IDR minor units via `money.bridge.js`).
 */

import {
  addMinor,
  mulQtyMinor,
  numericStringToMinor,
} from "../../core-bridge/money.bridge.js";
import { toUtcIsoTimestamp } from "../../lib/dates.js";

function unwrapSingleRelation(rel) {
  if (!rel) return null;
  return Array.isArray(rel) ? (rel[0] ?? null) : rel;
}

/**
 * Memetakan informasi armada (`delivery_allocations` + `carriers` + metadata overlay).
 * @param {Record<string, any> | null} allocationRow
 * @param {Record<string, any> | null} [metaOverlay]
 */
export function mapCarrierAllocationToDto(allocationRow, metaOverlay = null) {
  const carrierRow = unwrapSingleRelation(allocationRow?.carriers);
  if (!allocationRow && !carrierRow && !metaOverlay?.carrier) {
    return null;
  }

  const fallbackCarrier = metaOverlay?.carrier ?? {};
  return {
    allocationId:
      allocationRow?.allocation_id !== undefined
        ? Number(allocationRow.allocation_id)
        : null,
    carrierId:
      carrierRow?.carrier_id !== undefined
        ? Number(carrierRow.carrier_id)
        : allocationRow?.carrier_id !== undefined
          ? Number(allocationRow.carrier_id)
          : (fallbackCarrier.carrierId ?? null),
    carrierCode: carrierRow?.carrier_code ?? fallbackCarrier.carrierCode ?? null,
    carrierName: carrierRow?.carrier_name ?? fallbackCarrier.carrierName ?? null,
    vehiclePlate:
      allocationRow?.vehicle_plate ?? fallbackCarrier.vehiclePlate ?? null,
    driverName:
      allocationRow?.driver_name ?? fallbackCarrier.driverName ?? null,
    trackingNumber:
      allocationRow?.tracking_number ?? fallbackCarrier.trackingNumber ?? null,
    route: allocationRow?.route ?? fallbackCarrier.route ?? null,
    loadAmountMinor:
      allocationRow?.load_amount !== undefined &&
      allocationRow?.load_amount !== null
        ? numericStringToMinor(allocationRow.load_amount, "loadAmount")
        : (fallbackCarrier.loadAmountMinor ?? 0),
  };
}

/**
 * Memetakan metadata bukti tanda tangan (`signedDo`) apabila DO sudah `SIGNED`.
 * @param {Record<string, any>} doRow
 * @param {Record<string, any> | null} [metaOverlay]
 */
export function mapSignedDoMetadata(doRow, metaOverlay = null) {
  const isSigned =
    doRow.delivery_status === "SIGNED" || Boolean(doRow.signed_by_name);
  if (!isSigned) {
    return null;
  }

  return {
    receiverName: doRow.signed_by_name ?? null,
    signedAt: toUtcIsoTimestamp(doRow.signed_at),
    signedDoDate: doRow.signed_do_date ?? null,
    proofUrl: doRow.signed_do_file ?? null,
    signedDocumentRef: doRow.signed_do_file ?? null,
    signedByUserId:
      doRow.signed_by_user_id ?? metaOverlay?.signedByUserId ?? null,
    notes: doRow.sign_notes ?? metaOverlay?.signNotes ?? null,
  };
}

/**
 * Memetakan baris `delivery_details` dengan memperkaya info `salesOrderItemId` & nilai barang via `BigInt`.
 * @param {Array<Record<string, any>>} detailRows
 * @param {Map<string, { soDetailId: number, unitPriceMinor: number, orderedQty: number }>} soDetailByProductMap
 */
export function mapDeliveryItemRowsToDto(detailRows, soDetailByProductMap) {
  return (detailRows ?? []).map((row) => {
    const productId = Number(row.product_id);
    const qtyShipped = Number(row.qty_shipped);
    const soItemMeta = soDetailByProductMap.get(String(productId));
    const unitPriceMinor = soItemMeta?.unitPriceMinor ?? 0;
    const lineValueMinor = mulQtyMinor(unitPriceMinor, qtyShipped);

    return {
      id: Number(row.do_detail_id),
      doDetailId: Number(row.do_detail_id),
      salesOrderItemId: soItemMeta?.soDetailId ?? null,
      productId,
      quantity: qtyShipped,
      qtyShipped,
      orderedQuantity: soItemMeta?.orderedQty ?? null,
      unitPrice: unitPriceMinor,
      lineValueMinor,
    };
  });
}

/**
 * Memetakan baris `delivery_orders` beserta relasi menjadi DTO lengkap (untuk list maupun detail).
 * @param {{
 *   doRow: Record<string, any>,
 *   soDetailByProductMap?: Map<string, { soDetailId: number, unitPriceMinor: number, orderedQty: number }>,
 *   stockMovements?: Array<Record<string, any>>,
 *   metaOverlay?: Record<string, any> | null,
 *   includeFullDetail?: boolean
 * }} params
 */
export function mapDeliveryOrderToDto({
  doRow,
  soDetailByProductMap = new Map(),
  stockMovements = [],
  metaOverlay = null,
  includeFullDetail = false,
}) {
  const soRow = unwrapSingleRelation(doRow.sales_orders);
  const customerRow = unwrapSingleRelation(soRow?.customers);
  const allocationRow = unwrapSingleRelation(doRow.delivery_allocations);
  const rawDetails = Array.isArray(doRow.delivery_details)
    ? doRow.delivery_details
    : [];

  const items = mapDeliveryItemRowsToDto(rawDetails, soDetailByProductMap);
  const totalQuantity = items.reduce((acc, item) => acc + item.quantity, 0);
  const totalValueMinor =
    items.length > 0
      ? addMinor(...items.map((item) => item.lineValueMinor))
      : 0;

  const doId = Number(doRow.do_id);
  const salesOrderId = Number(doRow.so_id);
  const dispatchedAt =
    toUtcIsoTimestamp(doRow.dispatched_at) ??
    metaOverlay?.dispatchedAt ??
    toUtcIsoTimestamp(doRow.created_at);
  const signedAt = toUtcIsoTimestamp(doRow.signed_at);
  const createdByUserId =
    doRow.created_by ??
    metaOverlay?.createdByUserId ??
    soRow?.created_by ??
    null;

  const movementIds = stockMovements.map((m) => m.movementId);

  const baseDto = {
    id: doId,
    doId,
    doNumber: doRow.do_number,
    salesOrderId,
    soId: salesOrderId,
    soNumber: soRow?.so_number ?? null,
    soStatus: soRow?.order_status ?? null,
    customerId:
      customerRow?.customer_id !== undefined
        ? Number(customerRow.customer_id)
        : soRow?.customer_id !== undefined
          ? Number(soRow.customer_id)
          : null,
    customerName: customerRow?.customer_name ?? null,
    deliveryDate: doRow.delivery_date,
    carrier: mapCarrierAllocationToDto(allocationRow, metaOverlay),
    status: doRow.delivery_status,
    deliveryStatus: doRow.delivery_status,
    createdByUserId,
    dispatchedAt,
    signedAt,
    notes: doRow.notes ?? metaOverlay?.notes ?? null,
    itemSummary: {
      lineCount: items.length,
      totalQuantity,
      totalValueMinor,
    },
    items,
    stockMovementIds: movementIds,
    version: Number(doRow.version),
    createdAt: toUtcIsoTimestamp(doRow.created_at),
    updatedAt: toUtcIsoTimestamp(doRow.updated_at),
  };

  if (!includeFullDetail) {
    return baseDto;
  }

  return {
    ...baseDto,
    stockMovements,
    signedDo: mapSignedDoMetadata(doRow, metaOverlay),
  };
}
