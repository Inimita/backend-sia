/**
 * Route Handler: `/api/revenue/sales-orders/[soId]`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Detail lengkap Sales Order + `customerName` & `createdByUserId` (`cycle:read`)
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
} from "../../../../../src/server/revenue/lib/http.js";
import { getSalesOrderDetail } from "../../../../../src/server/revenue/modules/sales-orders/sales-orders.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const GET = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
  },
  async (_request, { params }) => {
    const detail = await getSalesOrderDetail(params?.soId);
    return jsonResponse(detail);
  },
);
