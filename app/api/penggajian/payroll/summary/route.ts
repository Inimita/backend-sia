import { NextResponse } from "next/server";
import { requireFinanceCycleRead } from "@/lib/auth/authorize";
import * as payrollService from "@/modules/penggajian/payroll/payroll.service";

export async function GET() {
  const auth = await requireFinanceCycleRead("penggajian", "payroll:totals");
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const data = await payrollService.getPayrollSummary();
    return NextResponse.json({ data }, { status: 200 });
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : "Gagal mengambil ringkasan penggajian.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
