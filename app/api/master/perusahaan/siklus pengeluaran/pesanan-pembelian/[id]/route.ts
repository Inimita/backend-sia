
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  getPo,
} from "@/modules/master/perusahaan/siklus-pengeluaran/pesanan-pembelian/pesanan-pembelian.service";

import { requireAuthorization } from "@/lib/auth/authorize";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(
  _request: NextRequest,
  { params }: RouteContext
) {
  try {
    const auth = await requireAuthorization(
      "pengeluaran",
      "cycle:read"
    );

    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const data = await getPo(id);

    return NextResponse.json({
      success: true,
      message: "Detail PO berhasil diambil",
      data,
    });
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "ID PO tidak valid",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    if (
      error instanceof Error &&
      error.message === "Pesanan pembelian tidak ditemukan"
    ) {
      return NextResponse.json(
        { success: false, message: error.message },
        { status: 404 }
      );
    }

    console.error("GET detail PO error:", error);

    return NextResponse.json(
      { success: false, message: "Gagal mengambil detail PO" },
      { status: 500 }
    );
  }
}
