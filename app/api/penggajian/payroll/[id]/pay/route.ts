import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as payrollService from "@/modules/penggajian/payroll/payroll.service";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthorization("penggajian", "payroll:disburse");
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { id } = await context.params;
    const payrollId = Number(id);
    if (Number.isNaN(payrollId)) {
      return NextResponse.json({ error: "ID penggajian tidak valid" }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const data = await payrollService.payPayroll(
      payrollId,
      body,
      auth.context.id_user
    );
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: any) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: `Validasi gagal: ${err.issues[0]?.path.join(".") ?? ""} ${err.issues[0]?.message ?? ""}`.trim(), details: err.flatten() },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: err.message || "Gagal memproses pembayaran gaji" },
      { status: 400 }
    );
  }
}