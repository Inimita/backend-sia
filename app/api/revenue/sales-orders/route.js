/**
 * Route Handler: `/api/revenue/sales-orders`
 * - GET  : Daftar Sales Orders terpaginasi (`{ items, total, nextCursor }`)
 * - POST : Pembuatan Sales Order baru (wajib `Idempotency-Key` & duty `sales_orders:write`)
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  jsonResponse,
  listResponse,
  parseJsonBody,
} from "../../../../src/server/revenue/lib/http.js";
import {
  createSalesOrder,
  listSalesOrders,
} from "../../../../src/server/revenue/modules/sales-orders/sales-orders.service.js";

export const GET = withRevenueAuth(
  {
    anyOfDuties: [
      REVENUE_DUTIES.SALES_ORDERS_READ,
      REVENUE_DUTIES.SALES_ORDERS_WRITE,
      REVENUE_DUTIES.SALES_ORDERS_APPROVE,
      REVENUE_DUTIES.CREDIT_MANAGE,
      REVENUE_DUTIES.DISPATCHES_READ,
      REVENUE_DUTIES.REVENUE_READ,
    ],
  },
  async (request) => {
    const { searchParams } = new URL(request.url);
    const result = await listSalesOrders(searchParams);
    return listResponse(result);
  },
);

export const POST = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.SALES_ORDERS_WRITE,
    requireIdempotency: true,
  },
  async (request, { actor, idempotencyKey }) => {
    const body = await parseJsonBody(request);
    const created = await createSalesOrder(body, actor, idempotencyKey);
    return jsonResponse(created, { status: 201 });
  },
);
