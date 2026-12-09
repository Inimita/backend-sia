/**
 * Route Handler: `/api/revenue/sales-orders/[soId]/credit-approval`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - POST    : Keputusan persetujuan kredit (`sales_orders:approve`: `FINANCE_STAFF` / `MANAGER_APPROVER`)
 *             Wajib `Idempotency-Key`, `expectedVersion`, dan `notCreator` (SoD -> 403).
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
import { decideCreditApproval } from "../../../../../../src/server/revenue/modules/sales-orders/sales-orders.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const POST = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.SALES_ORDERS_APPROVE,
    requireIdempotency: true,
  },
  async (request, { actor, params, idempotencyKey }) => {
    const body = await parseJsonBody(request);
    const updated = await decideCreditApproval(
      params?.soId,
      body,
      actor,
      idempotencyKey,
    );
    return jsonResponse(updated);
  },
);
