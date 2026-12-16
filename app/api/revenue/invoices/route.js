/**
 * Route Handler: `/api/revenue/invoices`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Daftar Customer Invoices terfilter & terpaginasi (`cycle:read`)
 * - POST    : Penerbitan Customer Invoice atomik + 3-Way Match + AR Ledger + Core/Tax Sync
 *             (`customer_invoices:write` + `Idempotency-Key`)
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
  createCustomerInvoice,
  listInvoices,
} from "../../../../src/server/revenue/modules/invoices/invoices.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const GET = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
    financeReadOnly: true,
  },
  async (request) => {
    const { searchParams } = new URL(request.url);
    const result = await listInvoices(searchParams);
    return listResponse(result);
  },
);

export const POST = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CUSTOMER_INVOICES_WRITE,
    requireIdempotency: true,
  },
  async (request, { actor, idempotencyKey }) => {
    const body = await parseJsonBody(request);
    const created = await createCustomerInvoice(body, actor, idempotencyKey);
    return jsonResponse(created, { status: 201 });
  },
);
