import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  requireAuthorization,
  requirePayrollSensitiveRead,
} from "@/lib/auth/authorize";
import * as payrollService from "@/modules/penggajian/payroll/payroll.service";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requirePayrollSensitiveRead();
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { id } = await context.params;
    const payrollId = Number(id);
    if (Number.isNaN(payrollId)) {
      return NextResponse.json({ error: "ID penggajian tidak valid" }, { status: 400 });
    }

    const data = await payrollService.getPenggajianById(payrollId);
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Data penggajian tidak ditemukan",
      },
      { status: 404 }
    );
  }
}

export async function PATCH(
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
    const data = await payrollService.updatePenggajian(payrollId, body);
    return NextResponse.json({ data }, { status: 200 });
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
            : "Gagal memperbarui penggajian",
      },
      { status: 400 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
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

    const data = await payrollService.deletePenggajian(payrollId);
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal menghapus penggajian",
      },
      { status: 400 }
    );
  }
}