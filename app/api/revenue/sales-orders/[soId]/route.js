/**
 * Route Handler: `/api/revenue/sales-orders/[soId]`
 * - GET : Detail lengkap Sales Order beserta items, discountAuthorization, stockChecks, dan creditApproval
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../../src/server/revenue/core-bridge/auth.bridge.js";
import { jsonResponse } from "../../../../../src/server/revenue/lib/http.js";
import { getSalesOrderDetail } from "../../../../../src/server/revenue/modules/sales-orders/sales-orders.service.js";

export const GET = withRevenueAuth(
  {
    anyOfDuties: [
      REVENUE_DUTIES.SALES_ORDERS_READ,
      REVENUE_DUTIES.SALES_ORDERS_WRITE,
      REVENUE_DUTIES.SALES_ORDERS_APPROVE,
      REVENUE_DUTIES.CREDIT_MANAGE,
      REVENUE_DUTIES.DISPATCHES_READ,
      REVENUE_DUTIES.REVENUE_READ,
    ],
  },
  async (_request, { params }) => {
    const detail = await getSalesOrderDetail(params?.soId);
    return jsonResponse(detail);
  },
);
