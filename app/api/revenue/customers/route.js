/**
 * Route Handler: `/api/revenue/customers`
 * - GET  : Daftar customer terpaginasi (`{ items, total, nextCursor }`)
 * - POST : Registrasi master customer baru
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
  createCustomer,
  listCustomers,
} from "../../../../src/server/revenue/modules/customers/customers.service.js";

export const GET = withRevenueAuth(
  {
    anyOfDuties: [
      REVENUE_DUTIES.CUSTOMERS_READ,
      REVENUE_DUTIES.REVENUE_READ,
      REVENUE_DUTIES.RECEIVABLES_READ,
      REVENUE_DUTIES.CREDIT_MANAGE,
    ],
  },
  async (request) => {
    const { searchParams } = new URL(request.url);
    const result = await listCustomers(searchParams);
    return listResponse(result);
  },
);

export const POST = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CUSTOMERS_WRITE,
  },
  async (request, { actor }) => {
    const body = await parseJsonBody(request);
    const created = await createCustomer(body, actor);
    return jsonResponse(created, { status: 201 });
  },
);
