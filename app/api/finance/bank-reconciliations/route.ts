import { NextResponse, type NextRequest } from "next/server";
import { requireFinanceAccess, requireFinanceStaff } from "@/lib/auth/authorize";
import {
  createBankReconciliation,
  listBankReconciliations,
} from "@/modules/akuntansi/akuntansi.service";
import { readJsonBody, reconciliationErrorResponse } from "./respond";

// GET /api/finance/bank-reconciliations — daftar sesi (seluruh Finance & Manager).
export async function GET() {
  try {
    const auth = await requireFinanceAccess();
    if (!auth.authorized) return auth.response;
    const data = await listBankReconciliations();
    return NextResponse.json({ success: true, data });
  } catch (error: unknown) {
    return reconciliationErrorResponse(error, "GET BANK RECONCILIATIONS");
  }
}

// POST /api/finance/bank-reconciliations — buat sesi + auto-match (Finance Staff).
export async function POST(request: NextRequest) {
  try {
    const auth = await requireFinanceStaff();
    if (!auth.authorized) return auth.response;
    const data = await createBankReconciliation(await readJsonBody(request), auth.id_user);
    return NextResponse.json(
      { success: true, message: "Sesi rekonsiliasi bank berhasil dibuat.", data },
      { status: 201 },
    );
  } catch (error: unknown) {
    return reconciliationErrorResponse(error, "POST BANK RECONCILIATION");
  }
}
