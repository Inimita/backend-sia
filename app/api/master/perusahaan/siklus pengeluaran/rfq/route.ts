import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  getAllRfq,
  createRfq,
} from "@/modules/master/perusahaan/siklus-pengeluaran/rfq/rfq.service";

import { requireAuthorization } from "@/lib/auth/authorize";

// GET: Daftar RFQ
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuthorization(
      "pengeluaran",
      "cycle:read"
    );

    if (!auth.authorized) return auth.response;

    const query = Object.fromEntries(
      request.nextUrl.searchParams.entries()
    );

    const data = await getAllRfq(query);

    return NextResponse.json({
      success: true,
      message: "Daftar RFQ berhasil diambil",
      data,
    });
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Parameter pencarian RFQ tidak valid",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    console.error("GET RFQ error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil daftar RFQ",
      },
      { status: 500 }
    );
  }
}

// POST: Membuat RFQ
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuthorization(
      "pengeluaran",
      "rfqs:write"
    );

    if (!auth.authorized) return auth.response;

    const body: unknown = await request.json();

    const data = await createRfq(
      body,
      auth.context.id_user
    );

    await writeAuditTrail({
      nama_tabel: "rfq",
      rekaman_id: data.rfq_id,
      aksi: "CREATE",
      actorId: auth.context.id_user,
      nilai_lama: null,
      nilai_baru: data,
      alasan: "Pembuatan permintaan penawaran harga (RFQ)",
    });

    return NextResponse.json(
      {
        success: true,
        message: "RFQ berhasil dibuat",
        data,
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Data RFQ tidak valid",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    if (error instanceof SyntaxError) {
      return NextResponse.json(
        { success: false, message: "Format JSON tidak valid" },
        { status: 400 }
      );
    }

    if (error instanceof Error) {
      const notFound = error.message.includes("tidak ditemukan");

      return NextResponse.json(
        { success: false, message: error.message },
        { status: notFound ? 404 : 409 }
      );
    }

    console.error("POST RFQ error:", error);

    return NextResponse.json(
      { success: false, message: "Terjadi kesalahan saat membuat RFQ" },
      { status: 500 }
    );
  }
}