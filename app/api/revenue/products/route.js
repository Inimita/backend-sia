/**
 * Route Handler: `/api/revenue/products`
 * - OPTIONS : Preflight CORS (`204 No Content`)
 * - GET     : Daftar master produk Ultra Jaya beserta satuan (`karton`), HPP, harga jual, dan stok (`cycle:read`)
 */

import {
  REVENUE_DUTIES,
  withRevenueAuth,
} from "../../../../src/server/revenue/core-bridge/auth.bridge.js";
import { listRevenueProducts } from "../../../../src/server/revenue/core-bridge/inventory.bridge.js";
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
    const items = await listRevenueProducts();
    return listResponse({
      items,
      total: items.length,
      nextCursor: null,
    });
  },
);
