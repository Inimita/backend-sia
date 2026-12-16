import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import { requireFinanceCycleRead } from "@/lib/auth/authorize";
import {
  AkuntansiError,
  listJurnal,
} from "@/modules/akuntansi/akuntansi.service";

export async function GET(request: NextRequest) {
  const auth = await requireFinanceCycleRead("pendapatan", "journals:read");
  if (!auth.authorized) return auth.response;

  try {
    const periode = request.nextUrl.searchParams.get("periode") ?? undefined;
    const data = await listJurnal("pendapatan", periode);

    return NextResponse.json(
      {
        success: true,
        message: "Daftar jurnal pendapatan berhasil diambil.",
        data,
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof AkuntansiError) {
      return NextResponse.json(
        { success: false, message: error.message },
        { status: error.status },
      );
    }

    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Parameter jurnal pendapatan tidak valid.",
          errors: error.issues,
        },
        { status: 400 },
      );
    }

    console.error("[GET_JURNAL_PENDAPATAN]", error);
    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil daftar jurnal pendapatan.",
      },
      { status: 500 },
    );
  }
}
