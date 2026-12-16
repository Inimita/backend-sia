import { NextRequest, NextResponse } from "next/server";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as payrollService from "@/modules/penggajian/payroll/payroll.service";

export async function PATCH(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthorization("penggajian", "payroll:approve");
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { id } = await context.params;
    const payrollId = Number(id);
    if (Number.isNaN(payrollId)) {
      return NextResponse.json({ error: "ID penggajian tidak valid" }, { status: 400 });
    }

    const data = await payrollService.returnToDraft(payrollId);
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Gagal mengembalikan penggajian ke draft" },
      { status: 400 }
    );
  }
}