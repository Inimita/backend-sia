// PATCH body: { id_item, jurnal_detail_id: number | null, status_cocok? } — Finance Staff.
import { NextResponse, type NextRequest } from "next/server";
import { requireFinanceStaff } from "@/lib/auth/authorize";
import { matchBankReconciliationItem } from "@/modules/akuntansi/akuntansi.service";
import { readJsonBody, reconciliationErrorResponse } from "../../respond";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  try {
    const auth = await requireFinanceStaff();
    if (!auth.authorized) return auth.response;
    const { id } = await params;
    const data = await matchBankReconciliationItem(id, await readJsonBody(request), auth.id_user);
    return NextResponse.json({ success: true, message: "Pencocokan tersimpan.", data });
  } catch (error: unknown) {
    return reconciliationErrorResponse(error, "PATCH BANK RECONCILIATION MATCH");
  }
}
