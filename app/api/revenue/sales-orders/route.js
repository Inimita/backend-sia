/**
 * Route Handler: `/api/revenue/sales-orders`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Daftar Sales Orders terpaginasi + `customerName` & `createdByUserId` (`cycle:read`)
 * - POST    : Pembuatan Sales Order baru (wajib `Idempotency-Key` & duty `sales_orders:write`)
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
  listResponse,
  parseJsonBody,
} from "../../../../src/server/revenue/lib/http.js";
import {
  createSalesOrder,
  listSalesOrders,
} from "../../../../src/server/revenue/modules/sales-orders/sales-orders.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const GET = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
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
