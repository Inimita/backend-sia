/**
 * Route Handler: `/api/revenue/delivery-orders/[id]/sign`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - POST    : Konfirmasi penerimaan barang bertanda tangan / Signed DO (`dispatches:write` + `Idempotency-Key`)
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
import { signDeliveryOrder } from "../../../../../../src/server/revenue/modules/delivery-orders/delivery-orders.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const POST = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.DISPATCHES_WRITE,
    requireIdempotency: true,
  },
  async (request, { actor, params, idempotencyKey }) => {
    const body = await parseJsonBody(request);
    const signed = await signDeliveryOrder(
      params?.id,
      body,
      actor,
      idempotencyKey,
    );
    return jsonResponse(signed);
  },
);
