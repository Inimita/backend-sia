import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import * as payrollService from "@/modules/penggajian/payroll/payroll.service";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id_karyawan = searchParams.get("id_karyawan");
    const status = searchParams.get("status");

    const data = await payrollService.getAllPenggajian({
      id_karyawan: id_karyawan ? Number(id_karyawan) : undefined,
      status: (status as any) || undefined,
    });

    return NextResponse.json({ data }, { status: 200 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Gagal mengambil data penggajian" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const data = await payrollService.createPenggajian(body);
    return NextResponse.json({ data }, { status: 201 });
  } catch (err: any) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Validasi gagal", details: err.flatten() },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: err.message || "Gagal membuat draft penggajian" },
      { status: 400 }
    );
  }
}