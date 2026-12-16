/**
 * Route Handler: `/api/revenue/reconciliations`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Daftar Rekonsiliasi Bank (`cycle:read`)
 * - POST    : Proses Rekonsiliasi Mutasi Bank atomik + deteksi MATCHED / DISCREPANCY
 *             (`reconciliation:write` + `Idempotency-Key`)
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
  listResponse,
  parseJsonBody,
} from "../../../../src/server/revenue/lib/http.js";
import {
  createBankReconciliation,
  listReconciliations,
} from "../../../../src/server/revenue/modules/reconciliations/reconciliations.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const GET = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
  },
  async (request) => {
    const { searchParams } = new URL(request.url);
    const result = await listReconciliations(searchParams);
    return listResponse(result);
  },
);

export const POST = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.RECONCILIATION_WRITE,
    requireIdempotency: true,
  },
  async (request, { actor, idempotencyKey }) => {
    const body = await parseJsonBody(request);
    const created = await createBankReconciliation(body, actor, idempotencyKey);
    return jsonResponse(created, { status: 201 });
  },
);
