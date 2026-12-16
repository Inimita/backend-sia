/**
 * Route Handler: `/api/revenue/invoices/[id]`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Detail lengkap Customer Invoice beserta items, DO tertaut, saldo AR, & riwayat `arLedgers` (`cycle:read`)
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
} from "../../../../../src/server/revenue/lib/http.js";
import { getInvoiceDetail } from "../../../../../src/server/revenue/modules/invoices/invoices.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const GET = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
  },
  async (_request, { params }) => {
    const detail = await getInvoiceDetail(params?.id);
    return jsonResponse(detail);
  },
);
