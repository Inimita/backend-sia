/**
 * Route Handler: `/api/revenue/sales-orders/[soId]/confirm`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - POST    : Konfirmasi Sales Order & reservasi stok (`stock:verify` atau `sales_orders:write` khusus `OPERATIONS_STAFF`)
 *             Wajib `Idempotency-Key`, `expectedVersion`, serta diskon & kredit telah `APPROVED`/`NOT_REQUIRED`.
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
  parseJsonBody,
} from "../../../../../../src/server/revenue/lib/http.js";
import { confirmSalesOrder } from "../../../../../../src/server/revenue/modules/sales-orders/sales-orders.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const POST = withRevenueAuth(
  {
    anyOfDuties: [
      REVENUE_DUTIES.STOCK_VERIFY,
      REVENUE_DUTIES.SALES_ORDERS_WRITE,
    ],
    requireIdempotency: true,
  },
  async (request, { actor, params, idempotencyKey }) => {
    const body = await parseJsonBody(request);
    const confirmed = await confirmSalesOrder(
      params?.soId,
      body,
      actor,
      idempotencyKey,
    );
    return jsonResponse(confirmed);
  },
);
