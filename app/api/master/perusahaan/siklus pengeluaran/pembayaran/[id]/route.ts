
import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { requireAuthorization } from "@/lib/auth/authorize";

import {
  getPembayaranById,
} from "@/modules/master/perusahaan/siklus-pengeluaran/pembayaran/pembayaran.service";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

// GET: Mengambil detail pembayaran berdasarkan ID
export async function GET(
  _request: Request,
  { params }: RouteContext,
) {
  const auth = await requireAuthorization(
    "pengeluaran",
    "cycle:read",
  );

  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { id } = await params;

    const result = await getPembayaranById(id);

    return NextResponse.json(
      {
        success: true,
        message: "Detail pembayaran berhasil diambil",
        data: result,
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "ID pembayaran tidak valid",
          errors: error.issues,
        },
        { status: 400 },
      );
    }

    if (
      error instanceof Error &&
      error.message === "Pembayaran tidak ditemukan"
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "Pembayaran tidak ditemukan",
        },
        { status: 404 },
      );
    }

    return NextResponse.json(
      {
        success: false,
        message: "Gagal mengambil detail pembayaran",
      },
      { status: 500 },
    );
  }
}
