/**
 * Route Handler: `/api/revenue/delivery-orders`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Daftar Delivery Orders (`cycle:read`)
 * - POST    : Penerbitan Delivery Order baru + deduksi stok atomik (`dispatches:write` + `Idempotency-Key`)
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
  createDeliveryOrder,
  listDeliveryOrders,
} from "../../../../src/server/revenue/modules/delivery-orders/delivery-orders.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const GET = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
  },
  async (request) => {
    const { searchParams } = new URL(request.url);
    const result = await listDeliveryOrders(searchParams);
    return listResponse(result);
  },
);

export const POST = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.DISPATCHES_WRITE,
    requireIdempotency: true,
  },
  async (request, { actor, idempotencyKey }) => {
    const body = await parseJsonBody(request);
    const created = await createDeliveryOrder(body, actor, idempotencyKey);
    return jsonResponse(created, { status: 201 });
  },
);
