/**
 * Mapper Row DB (`sales_orders`, `sales_order_details`, `discount_authorizations`,
 * `stock_checks`, `credit_approvals`) <-> DTO JSON API (camelCase + IDR minor units)
 */

import { getRevenueProductById } from "../../core-bridge/inventory.bridge.js";
import {
  minorToNumericString,
  numericStringToMinor,
} from "../../core-bridge/money.bridge.js";
import { toUtcIsoTimestamp } from "../../lib/dates.js";
import { getSalesOrderMetaOverlay } from "./sales-orders.repository.js";

/**
 * @param {Record<string, any> | null | undefined} customerRow
 */
export function mapEmbeddedCustomerSummary(customerRow) {
  if (!customerRow) return null;
  return {
    customerId: Number(customerRow.customer_id),
    customerCode: customerRow.customer_code,
    customerName: customerRow.customer_name,
    ...(customerRow.customer_status !== undefined
      ? { customerStatus: customerRow.customer_status }
      : {}),
    ...(customerRow.credit_limit !== undefined
      ? {
          creditLimit: numericStringToMinor(
            customerRow.credit_limit,
            "creditLimit",
          ),
        }
      : {}),
    ...(customerRow.payment_term_days !== undefined
      ? { paymentTermDays: Number(customerRow.payment_term_days) }
      : {}),
  };
}

/**
 * @param {Record<string, any>} itemRow
 */
export function mapSalesOrderItemRowToDto(itemRow) {
  const productId = Number(itemRow.product_id);
  const catalogProduct = getRevenueProductById(productId);
  return {
    soDetailId: Number(itemRow.so_detail_id),
    soId: Number(itemRow.so_id),
    productId,
    sku: catalogProduct?.sku ?? null,
    productName: catalogProduct?.productName ?? null,
    unit: catalogProduct?.unit ?? "karton",
    quantity: Number(itemRow.quantity),
    unitPrice: numericStringToMinor(itemRow.unit_price, "unitPrice"),
    lineTotal: numericStringToMinor(itemRow.line_total, "lineTotal"),
  };
}

/**
 * @param {Record<string, any> | null | undefined} row
 */
export function mapDiscountAuthRowToDto(row) {
  if (!row) return null;
  return {
    authId: Number(row.auth_id),
    soId: Number(row.so_id),
    requestedDiscount: String(row.requested_discount),
    businessReason: row.business_reason,
    authorizedBy: row.authorized_by ?? null,
    authorizedAt: toUtcIsoTimestamp(row.authorized_at),
    authStatus: row.auth_status,
    version: Number(row.version),
  };
}

/**
 * @param {Record<string, any>} row
 */
export function mapStockCheckRowToDto(row) {
  return {
    checkId: Number(row.check_id),
    soId: Number(row.so_id),
    productId: Number(row.product_id),
    qtySystem: Number(row.qty_system),
    qtyPhysical: Number(row.qty_physical),
    qtyDifference: Number(row.qty_difference),
    availabilityResult: row.availability_result,
    checkedBy: row.checked_by,
    checkDatetime: toUtcIsoTimestamp(row.check_datetime),
  };
}

/**
 * @param {Record<string, any> | null | undefined} row
 */
export function mapCreditApprovalRowToDto(row) {
  if (!row) return null;
  return {
    approvalId: Number(row.approval_id),
    soId: Number(row.so_id),
    creditExposure: numericStringToMinor(row.credit_exposure, "creditExposure"),
    remainingLimit: numericStringToMinor(row.remaining_limit, "remainingLimit"),
    decision: row.decision,
    reviewedBy: row.reviewed_by ?? null,
    reviewDatetime: toUtcIsoTimestamp(row.review_datetime),
    notes: row.notes ?? null,
    version: Number(row.version),
  };
}

/**
 * Memetakan baris `public.sales_orders` ke ringkasan item list API.
 * Menyertakan `customerName` dan `createdByUserId` di level atas untuk kebutuhan UI `PendapatanView`.
 * @param {Record<string, any>} row
 */
export function mapSalesOrderSummaryRowToDto(row) {
  const embeddedCustomerRaw = Array.isArray(row.customers)
    ? row.customers[0]
    : row.customers;
  const embeddedCustomer = mapEmbeddedCustomerSummary(embeddedCustomerRaw);
  const overlay = getSalesOrderMetaOverlay(row.so_id);

  return {
    soId: Number(row.so_id),
    soNumber: row.so_number,
    customerId: Number(row.customer_id),
    customerName: embeddedCustomer?.customerName ?? null,
    customer: embeddedCustomer,
    createdByUserId: row.created_by,
    createdBy: row.created_by,
    soDate: row.so_date,
    orderChannel: row.order_channel,
    warehouseId: overlay?.warehouseId ?? null,
    warehouseName:
      row.warehouse_name ?? overlay?.warehouseName ?? "Gudang Jadi Cimahi",
    paymentMethod: row.payment_method ?? overlay?.paymentMethod ?? "KREDIT",
    customerPoNumber: row.customer_po_number ?? null,
    subtotal: numericStringToMinor(row.subtotal, "subtotal"),
    discountAmount: numericStringToMinor(row.discount_amount, "discountAmount"),
    totalAmount: numericStringToMinor(row.total_amount, "totalAmount"),
    orderStatus: row.order_status,
    creditStatus: row.credit_status,
    version: Number(row.version),
    createdAt: toUtcIsoTimestamp(row.created_at),
    updatedAt: toUtcIsoTimestamp(row.updated_at),
    items: Array.isArray(row.sales_order_details)
      ? row.sales_order_details.map(mapSalesOrderItemRowToDto)
      : [],
    stockChecks: Array.isArray(row.stock_checks)
      ? row.stock_checks.map(mapStockCheckRowToDto)
      : [],
  };
}

/**
 * Memetakan keseluruhan agregat Sales Order menjadi DTO detail lengkap.
 * @param {{
 *   headerRow: Record<string, any>,
 *   customerRow: Record<string, any> | null,
 *   itemRows: Array<Record<string, any>>,
 *   discountAuthRow: Record<string, any> | null,
 *   stockCheckRows: Array<Record<string, any>>,
 *   creditApprovalRow: Record<string, any> | null
 * }} aggregate
 */
export function mapSalesOrderAggregateToDto({
  headerRow,
  customerRow,
  itemRows,
  discountAuthRow,
  stockCheckRows,
  creditApprovalRow,
}) {
  const base = mapSalesOrderSummaryRowToDto(headerRow);
  const resolvedCustomer =
    mapEmbeddedCustomerSummary(customerRow) ?? base.customer;

  return {
    ...base,
    customerName: resolvedCustomer?.customerName ?? base.customerName ?? null,
    customer: resolvedCustomer,
    items: (itemRows ?? []).map(mapSalesOrderItemRowToDto),
    discountAuthorization: mapDiscountAuthRowToDto(discountAuthRow),
    stockChecks: (stockCheckRows ?? []).map(mapStockCheckRowToDto),
    creditApproval: mapCreditApprovalRowToDto(creditApprovalRow),
  };
}

/**
 * Membangun payload INSERT `public.sales_orders`.
 */
export function buildSalesOrderHeaderInsertRow({
  soNumber,
  customerId,
  createdBy,
  soDate,
  orderChannel,
  warehouseName,
  paymentMethod,
  customerPoNumber,
  subtotalMinor,
  discountAmountMinor,
  totalAmountMinor,
  orderStatus,
  creditStatus,
}) {
  return {
    so_number: soNumber,
    customer_id: customerId,
    created_by: createdBy,
    so_date: soDate,
    order_channel: orderChannel,
    warehouse_name: warehouseName ?? null,
    payment_method: paymentMethod ?? "KREDIT",
    customer_po_number: customerPoNumber ?? null,
    subtotal: minorToNumericString(subtotalMinor, "subtotal"),
    discount_amount: minorToNumericString(discountAmountMinor, "discountAmount"),
    total_amount: minorToNumericString(totalAmountMinor, "totalAmount"),
    order_status: orderStatus,
    credit_status: creditStatus,
  };
}

/**
 * Membangun payload INSERT `public.sales_order_details`
 * (TANPA kolom `line_total` karena GENERATED ALWAYS di PostgreSQL).
 * @param {number | string} soId
 * @param {Array<{ productId: number, quantity: number, unitPrice: number }>} items
 */
export function buildSalesOrderDetailInsertRows(soId, items) {
  return items.map((item) => ({
    so_id: soId,
    product_id: item.productId,
    quantity: item.quantity,
    unit_price: minorToNumericString(item.unitPrice, "unitPrice"),
  }));
}

/**
 * Membangun payload INSERT `public.stock_checks`
 * (TANPA kolom `qty_difference` karena GENERATED ALWAYS di PostgreSQL).
 * @param {number | string} soId
 * @param {Array<{ productId: number, qtySystem: number, qtyHeld?: number, availabilityResult: string }>} stockResults
 * @param {string} checkedByUserId
 */
export function buildStockCheckInsertRows(soId, stockResults, checkedByUserId) {
  return stockResults.map((stock) => {
    const qtySystem = Math.max(0, Number(stock.qtySystem ?? 0));
    const qtyHeld = Math.max(0, Number(stock.qtyHeld ?? 0));
    const qtyPhysical = Math.max(0, qtySystem - qtyHeld);
    return {
      so_id: soId,
      product_id: stock.productId,
      qty_system: qtySystem,
      qty_physical: qtyPhysical,
      availability_result: stock.availabilityResult,
      checked_by: checkedByUserId,
    };
  });
}

/**
 * Membangun payload INSERT `public.discount_authorizations`.
 */
export function buildDiscountAuthInsertRow({
  soId,
  requestedDiscountRate,
  businessReason,
}) {
  return {
    so_id: soId,
    requested_discount: requestedDiscountRate,
    business_reason: businessReason,
    auth_status: "PENDING",
  };
}

/**
 * Membangun payload INSERT `public.credit_approvals`.
 */
export function buildCreditApprovalInsertRow({
  soId,
  creditExposureMinor,
  remainingLimitMinor,
  notes = null,
}) {
  return {
    so_id: soId,
    credit_exposure: minorToNumericString(creditExposureMinor, "creditExposure"),
    remaining_limit: minorToNumericString(remainingLimitMinor, "remainingLimit"),
    decision: "PENDING",
    notes,
  };
}
