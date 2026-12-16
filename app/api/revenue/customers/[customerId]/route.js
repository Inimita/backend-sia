/**
 * Route Handler: `/api/revenue/customers/[customerId]`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Detail satu customer + `activeExposure` (`cycle:read`)
 * - PATCH   : Update profil customer (`sales_orders:write`) & pengaturan kredit/status (`sales_orders:approve`)
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
  parseJsonBody,
} from "../../../../../src/server/revenue/lib/http.js";
import {
  getCustomerDetail,
  updateCustomer,
} from "../../../../../src/server/revenue/modules/customers/customers.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const GET = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
  },
  async (_request, { params }) => {
    const detail = await getCustomerDetail(params?.customerId);
    return jsonResponse(detail);
  },
);

export const PATCH = withRevenueAuth(
  {
    anyOfDuties: [
      REVENUE_DUTIES.SALES_ORDERS_WRITE,
      REVENUE_DUTIES.SALES_ORDERS_APPROVE,
    ],
  },
  async (request, { actor, params }) => {
    const body = await parseJsonBody(request);
    const updated = await updateCustomer(params?.customerId, body, actor);
    return jsonResponse(updated);
  },
);
