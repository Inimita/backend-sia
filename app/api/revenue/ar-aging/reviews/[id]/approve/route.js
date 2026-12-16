/**
 * Route Handler: `/api/revenue/ar-aging/reviews/[id]/approve`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - POST    : Persetujuan / Penolakan Tinjauan Umur Piutang dengan aturan SoD ketat
 *             (`aging:approve` — khusus `MANAGER_APPROVER` + `assertNotCreator` + `Idempotency-Key`)
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
  parseJsonBody,
} from "../../../../../../../src/server/revenue/lib/http.js";
import { approveArAgingReview } from "../../../../../../../src/server/revenue/modules/ar-aging/ar-aging.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const POST = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.AGING_APPROVE,
    requireIdempotency: true,
  },
  async (request, { actor, params, idempotencyKey }) => {
    const body = await parseJsonBody(request);
    const approved = await approveArAgingReview(
      params?.id,
      body,
      actor,
      idempotencyKey,
    );
    return jsonResponse(approved);
  },
);
