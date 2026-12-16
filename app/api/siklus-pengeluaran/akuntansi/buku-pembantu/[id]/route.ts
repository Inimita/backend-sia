
import { NextResponse } from "next/server";

import { findBukuPembantuByJurnal } from "@/modules/siklus-pengeluaran/akuntansi/akuntansi.repository";

import { requireAuthorization } from "@/lib/auth/authorize";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

// GET: Mengambil buku pembantu berdasarkan ID jurnal
export async function GET(
  _request: Request,
  context: RouteContext
) {
  try {
    const auth = await requireAuthorization(
      "pengeluaran",
      "cycle:read"
    );

    if (!auth.authorized) {
      return auth.response;
    }

    const { id } = await context.params;
    const jurnalId = Number(id);

    if (!Number.isSafeInteger(jurnalId) || jurnalId <= 0) {
      return NextResponse.json(
        {
          success: false,
          message: "ID jurnal tidak valid",
        },
        { status: 400 }
      );
    }

    const data = await findBukuPembantuByJurnal(jurnalId);

    return NextResponse.json(
      {
        success: true,
        message: "Daftar buku pembantu berhasil diambil",
        data,
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    console.error("GET BUKU PEMBANTU ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil daftar buku pembantu",
      },
      { status: 500 }
    );
  }
}
