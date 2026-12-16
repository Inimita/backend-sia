import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { requireFinanceCycleRead } from "@/lib/auth/authorize";
import { getJurnalById } from "@/modules/siklus-pengeluaran/akuntansi/akuntansi.service";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(_request: Request, context: RouteContext) {
  const auth = await requireFinanceCycleRead("pengeluaran", "journals:read");
  if (!auth.authorized) return auth.response;

  try {
    const { id } = await context.params;
    const data = await getJurnalById(id);

    return NextResponse.json(
      {
        success: true,
        message: "Jurnal pengeluaran berhasil diambil.",
        data,
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { success: false, message: "ID jurnal tidak valid." },
        { status: 400 },
      );
    }

    if (error instanceof Error && error.message === "Jurnal tidak ditemukan") {
      return NextResponse.json(
        { success: false, message: error.message },
        { status: 404 },
      );
    }

    console.error("[GET_JURNAL_PENGELUARAN_BY_ID]", error);
    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil jurnal pengeluaran.",
      },
      { status: 500 },
    );
  }
}