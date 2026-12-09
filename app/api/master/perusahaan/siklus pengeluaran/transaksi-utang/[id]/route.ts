
import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { requireAuthorization } from "@/lib/auth/authorize";
import { getTransaksiUtangById } from "@/modules/master/perusahaan/siklus-pengeluaran/transaksi-utang/transaksi-utang.service";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

export async function GET(
  _request: Request,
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

    const result = await getTransaksiUtangById(id);

    return NextResponse.json(
      {
        success: true,
        message: "Detail transaksi utang berhasil diambil",
        data: result,
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "ID transaksi utang tidak valid",
          errors: error.issues,
        },
        { status: 400 },
      );
    }

    if (
      error instanceof Error &&
      error.message === "Transaksi utang tidak ditemukan"
    ) {
      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: 404 },
      );
    }

    return NextResponse.json(
      {
        success: false,
        message: "Gagal mengambil detail transaksi utang",
      },
      { status: 500 },
    );
  }
}
