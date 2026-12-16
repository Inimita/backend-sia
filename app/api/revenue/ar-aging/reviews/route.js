/**
 * Route Handler: `/api/revenue/ar-aging/reviews`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Daftar snapshot Tinjauan Umur Piutang (`cycle:read`)
 * - POST    : Membuat snapshot Tinjauan Umur Piutang berstatus `PENDING_APPROVAL` (`cycle:read` + `Idempotency-Key`)
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
  listResponse,
  parseJsonBody,
} from "../../../../../src/server/revenue/lib/http.js";
import {
  createArAgingReviewSnapshot,
  listArAgingReviews,
} from "../../../../../src/server/revenue/modules/ar-aging/ar-aging.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const GET = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
  },
  async (request) => {
    const { searchParams } = new URL(request.url);
    const result = await listArAgingReviews(searchParams);
    return listResponse(result);
  },
);

export const POST = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
    requireIdempotency: true,
  },
  async (request, { actor, idempotencyKey }) => {
    const body = await parseJsonBody(request);
    const created = await createArAgingReviewSnapshot(
      body,
      actor,
      idempotencyKey,
    );
    return jsonResponse(created, { status: 201 });
  },
);
