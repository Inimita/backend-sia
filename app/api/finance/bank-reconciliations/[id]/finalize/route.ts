// POST — Manager Finance saja (pemisahan tugas dengan Finance Staff pembuat sesi).
import { NextResponse, type NextRequest } from "next/server";
import { requireFinanceManager } from "@/lib/auth/authorize";
import { finalizeBankReconciliation } from "@/modules/akuntansi/akuntansi.service";
import { reconciliationErrorResponse } from "../../respond";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(_request: NextRequest, { params }: RouteContext) {
  try {
    const auth = await requireFinanceManager();
    if (!auth.authorized) return auth.response;
    const { id } = await params;
    const data = await finalizeBankReconciliation(id, auth.id_user);
    return NextResponse.json({ success: true, message: "Rekonsiliasi bank berhasil difinalisasi.", data });
  } catch (error: unknown) {
    return reconciliationErrorResponse(error, "POST BANK RECONCILIATION FINALIZE");
  }
}
