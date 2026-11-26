/**
 * Route Handler: `/api/revenue/customers/[customerId]`
 * - GET   : Detail satu customer
 * - PATCH : Update profil customer (`customers:write`) & pengaturan kredit (`credit:manage`) dengan `expectedVersion`
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  jsonResponse,
  parseJsonBody,
} from "../../../../../src/server/revenue/lib/http.js";
import {
  getCustomerDetail,
  updateCustomer,
} from "../../../../../src/server/revenue/modules/customers/customers.service.js";

export const GET = withRevenueAuth(
  {
    anyOfDuties: [
      REVENUE_DUTIES.CUSTOMERS_READ,
      REVENUE_DUTIES.REVENUE_READ,
      REVENUE_DUTIES.RECEIVABLES_READ,
      REVENUE_DUTIES.CREDIT_MANAGE,
    ],
  },
  async (_request, { params }) => {
    const detail = await getCustomerDetail(params?.customerId);
    return jsonResponse(detail);
  },
);

export const PATCH = withRevenueAuth(
  {
    anyOfDuties: [
      REVENUE_DUTIES.CUSTOMERS_WRITE,
      REVENUE_DUTIES.CREDIT_MANAGE,
    ],
  },
  async (request, { actor, params }) => {
    const body = await parseJsonBody(request);
    const updated = await updateCustomer(params?.customerId, body, actor);
    return jsonResponse(updated);
  },
);
