import { NextResponse, type NextRequest } from "next/server";
import { requireAnyAuthorization } from "@/lib/auth/authorize";
import { cycleReportQuerySchema, getCycleReport } from "@/modules/akuntansi/akuntansi.service";

// GET /api/finance/cycle-reports?cycle=pendapatan|pengeluaran|penggajian
// Hanya baca. Anggota siklus (cycle:read) maupun seluruh Finance & Manager boleh.
export async function GET(request: NextRequest) {
  const parsed = cycleReportQuerySchema.safeParse({
    cycle: request.nextUrl.searchParams.get("cycle") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, message: parsed.error.issues[0]?.message ?? "Parameter cycle tidak valid" },
      { status: 422 },
    );
  }

  try {
    const auth = await requireAnyAuthorization(parsed.data.cycle, ["cycle:read"], {
      allowFinance: true,
    });
    if (!auth.authorized) return auth.response;

    const data = await getCycleReport(parsed.data.cycle);
    return NextResponse.json({ success: true, data });
  } catch (error: unknown) {
    console.error("GET FINANCE CYCLE REPORT ERROR:", error);
    return NextResponse.json(
      { success: false, message: "Terjadi kesalahan saat memuat laporan siklus." },
      { status: 500 },
    );
  }
}
