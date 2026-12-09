/**
 * Route Handler: `/api/revenue/ar-aging/reviews/[id]`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Detail snapshot Tinjauan Umur Piutang (`cycle:read`)
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
} from "../../../../../../src/server/revenue/lib/http.js";
import { getArAgingReviewDetail } from "../../../../../../src/server/revenue/modules/ar-aging/ar-aging.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const GET = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
  },
  async (_request, { params }) => {
    const detail = await getArAgingReviewDetail(params?.id);
    return jsonResponse(detail);
  },
);
