
import { NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  getAuditTrailById,
} from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.service";

import {
  requireAuthorization,
} from "@/lib/auth/authorize";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

// GET: Mengambil detail rekaman audit berdasarkan ID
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

    const data = await getAuditTrailById(id);

    return NextResponse.json(
      {
        success: true,
        message: "Detail riwayat audit berhasil diambil",
        data,
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "ID rekaman audit tidak valid",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    if (
      error instanceof Error &&
      error.message === "Rekaman audit tidak ditemukan"
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "Rekaman audit tidak ditemukan",
        },
        { status: 404 }
      );
    }

    console.error("GET DETAIL AUDIT TRAIL ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil detail riwayat audit",
      },
      { status: 500 }
    );
  }
}
