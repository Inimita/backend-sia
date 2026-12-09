/**
 * Route Handler: `/api/revenue/sales-orders/[soId]/verify-stock`
 * Melayani URL `POST /api/revenue/sales-orders/:id/verify-stock`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - POST    : Verifikasi ketersediaan stok untuk seluruh sisa item SO (`stock:verify` + `Idempotency-Key`)
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
  parseOptionalJsonBody,
} from "../../../../../../src/server/revenue/lib/http.js";
import { verifySalesOrderStock } from "../../../../../../src/server/revenue/modules/sales-orders/sales-orders.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const POST = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.STOCK_VERIFY,
    requireIdempotency: true,
  },
  async (request, { actor, params, idempotencyKey }) => {
    const body = await parseOptionalJsonBody(request);
    const result = await verifySalesOrderStock(
      params?.soId,
      body,
      actor,
      idempotencyKey,
    );
    return jsonResponse(result);
  },
);
