import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { requireFinanceCycleRead } from "@/lib/auth/authorize";
import {
  AkuntansiError,
  getJurnalDetail,
} from "@/modules/akuntansi/akuntansi.service";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(_request: Request, context: RouteContext) {
  const auth = await requireFinanceCycleRead("pendapatan", "journals:read");
  if (!auth.authorized) return auth.response;

  try {
    const { id } = await context.params;
    const data = await getJurnalDetail("pendapatan", id);

    return NextResponse.json(
      {
        success: true,
        message: "Jurnal pendapatan berhasil diambil.",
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
        { success: false, message: "ID jurnal tidak valid." },
        { status: 400 },
      );
    }

    console.error("[GET_JURNAL_PENDAPATAN_BY_ID]", error);
    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil jurnal pendapatan.",
      },
      { status: 500 },
    );
  }
}
