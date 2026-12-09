
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  getRfqById,
} from "@/modules/master/perusahaan/siklus-pengeluaran/rfq/rfq.service";

import { requireAuthorization } from "@/lib/auth/authorize";

type RouteContext = {
  params: Promise<{ id: string }>;
};

// GET: Detail RFQ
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
    const data = await getRfqById(id);

    return NextResponse.json({
      success: true,
      message: "Detail RFQ berhasil diambil",
      data,
    });
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "ID RFQ tidak valid",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    if (
      error instanceof Error &&
      error.message === "RFQ tidak ditemukan"
    ) {
      return NextResponse.json(
        { success: false, message: error.message },
        { status: 404 }
      );
    }

    console.error("GET detail RFQ error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil detail RFQ",
      },
      { status: 500 }
    );
  }
}
