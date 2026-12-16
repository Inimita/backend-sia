import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  requireAuthorization,
  requirePayrollSensitiveRead,
} from "@/lib/auth/authorize";
import * as payrollService from "@/modules/penggajian/payroll/payroll.service";
import type { PayrollStatus } from "@/modules/penggajian/payroll/payroll.types";

function isPayrollStatus(value: string | null): value is PayrollStatus {
  return (
    value === "Draft_HRD" ||
    value === "Approved_Finance" ||
    value === "Paid_Bank"
  );
}

export async function GET(req: NextRequest) {
  const auth = await requirePayrollSensitiveRead();
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { searchParams } = new URL(req.url);
    const id_karyawan = searchParams.get("id_karyawan");
    const rawStatus = searchParams.get("status");
    if (rawStatus !== null && rawStatus !== "" && !isPayrollStatus(rawStatus)) {
      return NextResponse.json(
        { error: "Status penggajian tidak valid." },
        { status: 400 },
      );
    }

    const data = await payrollService.getAllPenggajian({
      id_karyawan: id_karyawan ? Number(id_karyawan) : undefined,
      status: rawStatus || undefined,
    });

    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal mengambil data penggajian",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuthorization("penggajian", "payroll:calculate");
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const body = await req.json();
    const data = await payrollService.createPenggajian(body);
    return NextResponse.json({ data }, { status: 201 });
  } catch (err: unknown) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Validasi gagal", details: err.flatten() },
        { status: 400 }
      );
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal membuat draft penggajian",
      },
      { status: 400 }
    );
  }
}