import { NextResponse, type NextRequest } from "next/server";
import { requireFinanceManager } from "@/lib/auth/authorize";
import { closeAccountingPeriod } from "@/modules/akuntansi/akuntansi.service";
import { PeriodeAkuntansiError } from "@/modules/akuntansi/periode-akuntansi.service";

// POST /api/finance/periods/close — body { tahun, bulan, catatan? }. Manager Finance saja.
export async function POST(request: NextRequest) {
  try {
    const auth = await requireFinanceManager();
    if (!auth.authorized) return auth.response;

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { success: false, message: "Body permintaan harus berupa JSON." },
        { status: 400 },
      );
    }

    const data = await closeAccountingPeriod(body, auth.id_user);
    return NextResponse.json(
      { success: true, message: `Periode ${data.periode} berhasil ditutup.`, data },
      { status: 200 },
    );
  } catch (error: unknown) {
    if (error instanceof PeriodeAkuntansiError) {
      return NextResponse.json(
        { success: false, message: error.message },
        { status: error.status },
      );
    }
    console.error("POST FINANCE PERIOD CLOSE ERROR:", error);
    return NextResponse.json(
      { success: false, message: "Terjadi kesalahan saat menutup periode akuntansi." },
      { status: 500 },
    );
  }
}
