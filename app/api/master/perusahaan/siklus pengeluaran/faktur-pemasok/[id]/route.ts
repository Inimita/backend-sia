
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import { requireAuthorization } from "@/lib/auth/authorize";
import { getFakturPemasokById } from "@/modules/master/perusahaan/siklus-pengeluaran/faktur-pemasok/faktur-pemasok.service";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(
  _request: NextRequest,
  context: RouteContext,
) {
  const auth = await requireAuthorization(
    "pengeluaran",
    "cycle:read",
  );

  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { id } = await context.params;

    const result = await getFakturPemasokById(id);

    return NextResponse.json(
      {
        success: true,
        message: "Detail faktur pemasok berhasil diambil",
        data: result,
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "ID faktur pemasok tidak valid",
          errors: error.issues,
        },
        { status: 400 },
      );
    }

    if (
      error instanceof Error &&
      error.message === "Faktur pemasok tidak ditemukan"
    ) {
      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: 404 },
      );
    }

    console.error("GET detail faktur pemasok error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Gagal mengambil detail faktur pemasok",
      },
      { status: 500 },
    );
  }
}
