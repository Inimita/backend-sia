/**
 * Route Handler: `/api/revenue/delivery-orders/[id]`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Detail lengkap Delivery Order beserta items, carrier, stockMovements, & signedDo (`cycle:read`)
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
} from "../../../../../src/server/revenue/lib/http.js";
import { getDeliveryOrderDetail } from "../../../../../src/server/revenue/modules/delivery-orders/delivery-orders.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const GET = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
  },
  async (_request, { params }) => {
    const detail = await getDeliveryOrderDetail(params?.id);
    return jsonResponse(detail);
  },
);
