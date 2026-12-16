/**
 * Route Handler: `/api/revenue/warehouses`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Daftar master gudang pengiriman Siklus Pendapatan (`cycle:read`)
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../src/server/revenue/core-bridge/auth.bridge.js";
import { listRevenueWarehouses } from "../../../../src/server/revenue/core-bridge/inventory.bridge.js";
import {
  handleCorsPreflight,
  listResponse,
} from "../../../../src/server/revenue/lib/http.js";

export function OPTIONS(request) {
  return handleCorsPreflight(request);
}

export const GET = withRevenueAuth(
  {
    duty: REVENUE_DUTIES.CYCLE_READ,
  },
  async () => {
    const items = listRevenueWarehouses();
    return listResponse({
      items,
      total: items.length,
      nextCursor: null,
    });
  },
);
