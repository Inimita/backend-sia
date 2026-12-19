import { NextResponse } from "next/server";
import { requireFinanceAccess } from "@/lib/auth/authorize";
import { listAccountingPeriods } from "@/modules/akuntansi/akuntansi.service";

// GET /api/finance/periods — daftar periode akuntansi beserta status & jumlah jurnal.
export async function GET() {
  try {
    const auth = await requireFinanceAccess();
    if (!auth.authorized) return auth.response;

    const data = await listAccountingPeriods();
    return NextResponse.json({ success: true, data });
  } catch (error: unknown) {
    console.error("GET FINANCE PERIODS ERROR:", error);
    return NextResponse.json(
      { success: false, message: "Terjadi kesalahan saat mengambil periode akuntansi." },
      { status: 500 },
    );
  }
}
