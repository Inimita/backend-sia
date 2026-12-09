/**
 * Route Handler: `/api/revenue/customers`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Daftar customer terpaginasi (`{ items, total, nextCursor }`) + `activeExposure` (`cycle:read`)
 * - POST    : Registrasi master customer baru (`sales_orders:write`)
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
  createCustomer,
  listCustomers,
} from "../../../../src/server/revenue/modules/customers/customers.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const GET = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
  },
  async (request) => {
    const { searchParams } = new URL(request.url);
    const result = await listCustomers(searchParams);
    return listResponse(result);
  },
);

export const POST = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.SALES_ORDERS_WRITE,
  },
  async (request, { actor }) => {
    const body = await parseJsonBody(request);
    const created = await createCustomer(body, actor);
    return jsonResponse(created, { status: 201 });
  },
);
