// POST body: { id_item, deskripsi? } — jurnal PENYESUAIAN_BANK 5106/4201 lawan 1101 (Finance Staff).
import { NextResponse, type NextRequest } from "next/server";
import { requireFinanceStaff } from "@/lib/auth/authorize";
import { adjustBankReconciliationItem } from "@/modules/akuntansi/akuntansi.service";
import { readJsonBody, reconciliationErrorResponse } from "../../respond";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: RouteContext) {
  try {
    const auth = await requireFinanceStaff();
    if (!auth.authorized) return auth.response;
    const { id } = await params;
    const data = await adjustBankReconciliationItem(id, await readJsonBody(request), auth.id_user);
    return NextResponse.json({ success: true, message: "Jurnal penyesuaian bank berhasil diposting.", data });
  } catch (error: unknown) {
    return reconciliationErrorResponse(error, "POST BANK RECONCILIATION ADJUST");
  }
}
