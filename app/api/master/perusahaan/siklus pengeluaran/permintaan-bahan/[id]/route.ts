
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  getPermintaanBahanById,
} from "@/modules/master/perusahaan/siklus-pengeluaran/permintaan-bahan/permintaan-bahan.service";

import { requireAuthorization } from "@/lib/auth/authorize";

type RouteContext = {
  params: Promise<{ id: string }>;
};

// GET: Mengambil detail permintaan bahan
export async function GET(
  _request: NextRequest,
  { params }: RouteContext
) {
  try {
    const auth = await requireAuthorization(
      "pengeluaran",
      "cycle:read"
    );

    if (!auth.authorized) {
      return auth.response;
    }

    const { id } = await params;

    const data = await getPermintaanBahanById(id);

    return NextResponse.json(
      {
        success: true,
        message: "Detail permintaan bahan berhasil diambil",
        data,
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "ID permintaan bahan tidak valid",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    if (
      error instanceof Error &&
      error.message === "Permintaan bahan tidak ditemukan"
    ) {
      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: 404 }
      );
    }

    console.error("GET detail permintaan bahan error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil detail permintaan bahan",
      },
      { status: 500 }
    );
  }
}
