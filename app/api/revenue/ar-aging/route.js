/**
 * Route Handler: `/api/revenue/ar-aging`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Laporan Umur Piutang (AR Aging) per bucket & per pelanggan berbasis `BigInt` (`cycle:read`)
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
} from "../../../../src/server/revenue/lib/http.js";
import { getArAgingReport } from "../../../../src/server/revenue/modules/ar-aging/ar-aging.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const GET = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
    financeReadOnly: true,
  },
  async (request) => {
    const { searchParams } = new URL(request.url);
    const report = await getArAgingReport(searchParams);
    return jsonResponse(report);
  },
);
