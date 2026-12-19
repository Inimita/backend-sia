import { NextResponse, type NextRequest } from "next/server";
import { requireFinanceAccess } from "@/lib/auth/authorize";
import { getBankReconciliation } from "@/modules/akuntansi/akuntansi.service";
import { reconciliationErrorResponse } from "../respond";

type RouteContext = { params: Promise<{ id: string }> };

// GET /api/finance/bank-reconciliations/[id] — header, item, dan mutasi 1101 periode tsb.
export async function GET(_request: NextRequest, { params }: RouteContext) {
  try {
    const auth = await requireFinanceAccess();
    if (!auth.authorized) return auth.response;
    const { id } = await params;
    const data = await getBankReconciliation(id);
    return NextResponse.json({ success: true, data });
  } catch (error: unknown) {
    return reconciliationErrorResponse(error, "GET BANK RECONCILIATION");
  }
}
