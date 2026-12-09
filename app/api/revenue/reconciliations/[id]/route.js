/**
 * Route Handler: `/api/revenue/reconciliations/[id]`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Detail lengkap Rekonsiliasi Bank beserta rincian baris mutasi (`cycle:read`)
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
} from "../../../../../src/server/revenue/lib/http.js";
import { getReconciliationDetail } from "../../../../../src/server/revenue/modules/reconciliations/reconciliations.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const GET = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
  },
  async (_request, { params }) => {
    const detail = await getReconciliationDetail(params?.id);
    return jsonResponse(detail);
  },
);
