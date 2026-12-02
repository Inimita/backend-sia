/**
 * Route Handler: `/api/revenue/sales-orders/[soId]/discount-approval`
 * - POST : Keputusan otorisasi diskon > 5% oleh `MANAGER_APPROVER` (`sales_orders:approve`)
 *          Wajib `Idempotency-Key`, `expectedVersion`, dan `notCreator` (SoD -> 403).
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  jsonResponse,
  parseJsonBody,
} from "../../../../../../src/server/revenue/lib/http.js";
import { decideDiscountApproval } from "../../../../../../src/server/revenue/modules/sales-orders/sales-orders.service.js";

export const POST = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.SALES_ORDERS_APPROVE,
    requireIdempotency: true,
  },
  async (request, { actor, params, idempotencyKey }) => {
    const body = await parseJsonBody(request);
    const updated = await decideDiscountApproval(
      params?.soId,
      body,
      actor,
      idempotencyKey,
    );
    return jsonResponse(updated);
  },
);
