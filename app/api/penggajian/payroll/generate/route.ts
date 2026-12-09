import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import * as payrollService from "@/modules/penggajian/payroll/payroll.service";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const data = await payrollService.generateDraftPenggajian(body);
    return NextResponse.json({ data }, { status: 201 });
  } catch (err: any) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Validasi gagal", details: err.flatten() },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: err.message || "Gagal generate draft penggajian" },
      { status: 400 }
    );
  }
}