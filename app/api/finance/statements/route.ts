import { NextResponse, type NextRequest } from "next/server";
import { requireFinanceAccess } from "@/lib/auth/authorize";
import {
  getFinancialStatements,
  LaporanKeuanganError,
} from "@/modules/akuntansi/akuntansi.service";

// GET /api/finance/statements?dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD
export async function GET(request: NextRequest) {
  try {
    const auth = await requireFinanceAccess();
    if (!auth.authorized) return auth.response;

    const query = Object.fromEntries(request.nextUrl.searchParams.entries());
    const data = await getFinancialStatements(query);
    return NextResponse.json({ success: true, data });
  } catch (error: unknown) {
    if (error instanceof LaporanKeuanganError) {
      return NextResponse.json(
        { success: false, message: error.message },
        { status: error.status },
      );
    }
    console.error("GET FINANCE STATEMENTS ERROR:", error);
    return NextResponse.json(
      { success: false, message: "Terjadi kesalahan saat menyusun laporan keuangan." },
      { status: 500 },
    );
  }
}
