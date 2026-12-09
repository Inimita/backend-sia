/**
 * Route Handler: `/api/revenue/invoices/three-way-match`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - POST    : Preview & validasi ketat 3-Way Matching (Confirmed SO vs Signed DO vs Draft Invoice)
 *             tanpa menulis ke database (`customer_invoices:write`).
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
  parseJsonBody,
} from "../../../../../src/server/revenue/lib/http.js";
import { previewThreeWayMatch } from "../../../../../src/server/revenue/modules/invoices/invoices.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const POST = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CUSTOMER_INVOICES_WRITE,
  },
  async (request) => {
    const body = await parseJsonBody(request);
    const preview = await previewThreeWayMatch(body);
    return jsonResponse(preview);
  },
);
