
import { NextResponse } from "next/server";

import {
  getJurnalById,
} from "@/modules/master/perusahaan/siklus-pengeluaran/akuntansi/akuntansi.service";

import {
  requireAuthorization,
} from "@/lib/auth/authorize";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

// GET: Mengambil detail jurnal berdasarkan ID
export async function GET(
  _request: Request,
  context: RouteContext
) {
  try {
    const auth = await requireAuthorization("pengeluaran", "cycle:read");

    if (!auth.authorized) {
      return auth.response;
    }

    const { id } = await context.params;

    const data = await getJurnalById(id);

    return NextResponse.json(
      {
        success: true,
        message: "Detail jurnal berhasil diambil",
        data,
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    if (
      error instanceof Error &&
      error.message === "Jurnal tidak ditemukan"
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "Jurnal tidak ditemukan",
        },
        { status: 404 }
      );
    }

    console.error("GET DETAIL JURNAL ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil detail jurnal",
      },
      { status: 500 }
    );
  }
}
