import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import * as payrollService from "@/modules/penggajian/payroll/payroll.service";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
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
        { error: "Validasi gagal", details: err.flatten() },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: err.message || "Gagal menambahkan tunjangan" },
      { status: 400 }
    );
  }
}