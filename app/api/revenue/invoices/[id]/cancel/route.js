import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../../../src/server/revenue/core-bridge/auth.bridge.js";
import {
  handleCorsPreflight,
  jsonResponse,
  parseJsonBody,
} from "../../../../../../src/server/revenue/lib/http.js";
import { cancelCustomerInvoice } from "../../../../../../src/server/revenue/modules/invoices/invoices.service.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const POST = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CUSTOMER_INVOICES_WRITE,
  },
  async (request, { actor, params }) => {
    const body = await parseJsonBody(request).catch(() => ({}));
    const cancelled = await cancelCustomerInvoice(
      params?.id,
      body?.reason ?? body?.alasan,
      actor,
    );
    return jsonResponse(cancelled);
  },
);
