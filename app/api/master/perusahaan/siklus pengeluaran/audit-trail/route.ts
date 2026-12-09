
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  listAuditTrail,
} from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.service";

import {
  requireAuthorization,
} from "@/lib/auth/authorize";

// GET: Mengambil daftar riwayat audit
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuthorization(
      "pengeluaran",
      "cycle:read"
    );

    if (!auth.authorized) {
      return auth.response;
    }

    const query = Object.fromEntries(
      request.nextUrl.searchParams.entries()
    );

    const data = await listAuditTrail(query);

    return NextResponse.json(
      {
        success: true,
        message: "Daftar riwayat audit berhasil diambil",
        data,
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Parameter pencarian audit tidak valid",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    console.error("GET AUDIT TRAIL ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil riwayat audit",
      },
      { status: 500 }
    );
  }
}
