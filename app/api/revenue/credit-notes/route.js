import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
  parseJsonBody,
} from "../../../../src/server/revenue/lib/http.js";
import {
  issueCreditNote,
  listCreditNotes,
} from "../../../../src/server/revenue/modules/credit-notes/credit-notes.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const GET = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
  },
  async (request) => {
    const { searchParams } = new URL(request.url);
    const data = await listCreditNotes(searchParams);
    return jsonResponse({ items: data });
  },
);

export const POST = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CUSTOMER_INVOICES_WRITE,
    requireIdempotency: true,
  },
  async (request, { actor, idempotencyKey }) => {
    const body = await parseJsonBody(request);
    const issued = await issueCreditNote(body, actor, idempotencyKey);
    return jsonResponse(issued, { status: 201 });
  },
);
