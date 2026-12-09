/**
 * Route Handler: `/api/revenue/cash-receipts/[id]`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Detail lengkap satu Penerimaan Kas beserta alokasi faktur (`cycle:read`)
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
} from "../../../../../src/server/revenue/lib/http.js";
import { getCashReceiptDetail } from "../../../../../src/server/revenue/modules/cash-receipts/cash-receipts.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const GET = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
  },
  async (_request, { params }) => {
    const detail = await getCashReceiptDetail(params?.id);
    return jsonResponse(detail);
  },
);
