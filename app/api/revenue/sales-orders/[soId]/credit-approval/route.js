/**
 * Route Handler: `/api/revenue/sales-orders/[soId]/credit-approval`
 * - POST : Keputusan persetujuan kredit oleh `MANAGER_APPROVER` (`sales_orders:approve` atau `credit:manage`)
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
import { decideCreditApproval } from "../../../../../../src/server/revenue/modules/sales-orders/sales-orders.service.js";

export const POST = withRevenueAuth(
  {
    anyOfDuties: [
      REVENUE_DUTIES.SALES_ORDERS_APPROVE,
      REVENUE_DUTIES.CREDIT_MANAGE,
    ],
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
