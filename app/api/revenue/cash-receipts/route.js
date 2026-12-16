/**
 * Route Handler: `/api/revenue/cash-receipts`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Daftar Penerimaan Kas terfilter & terpaginasi (`cycle:read`)
 * - POST    : Pencatatan Penerimaan Kas atomik (mendukung cicilan & multi-invoice)
 *             (`receipts_incoming:write` + `Idempotency-Key`)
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
  createCashReceipt,
  listCashReceipts,
} from "../../../../src/server/revenue/modules/cash-receipts/cash-receipts.service.js";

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
    const result = await listCashReceipts(searchParams);
    return listResponse(result);
  },
);

export const POST = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.RECEIPTS_INCOMING_WRITE,
    requireIdempotency: true,
  },
  async (request, { actor, idempotencyKey }) => {
    const body = await parseJsonBody(request);
    const created = await createCashReceipt(body, actor, idempotencyKey);
    return jsonResponse(created, { status: 201 });
  },
);
