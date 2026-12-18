import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as payrollService from "@/modules/penggajian/payroll/payroll.service";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthorization("penggajian", "payroll:calculate");
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { id } = await context.params;
    const payrollId = Number(id);
    if (Number.isNaN(payrollId)) {
      return NextResponse.json({ error: "ID penggajian tidak valid" }, { status: 400 });
    }

    const body = await req.json();
    const data = await payrollService.addTunjangan(payrollId, body);
    return NextResponse.json({ data }, { status: 201 });
  } catch (err: any) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: `Validasi gagal: ${err.issues[0]?.path.join(".") ?? ""} ${err.issues[0]?.message ?? ""}`.trim(), details: err.flatten() },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: err.message || "Gagal menambahkan tunjangan" },
      { status: 400 }
    );
  }
}