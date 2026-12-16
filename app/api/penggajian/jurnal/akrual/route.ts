import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireNonFinanceMutationAuthorization } from "@/lib/auth/authorize";
import * as jurnalService from "@/modules/penggajian/jurnal/jurnal.service";

export async function POST(req: NextRequest) {
  const auth = await requireNonFinanceMutationAuthorization(
    "penggajian",
    "payroll:calculate",
  );
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const body = await req.json();
    const data = await jurnalService.createJurnalAkrual(body);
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
            : "Gagal membuat jurnal akrual",
      },
      { status: 400 }
    );
  }
}