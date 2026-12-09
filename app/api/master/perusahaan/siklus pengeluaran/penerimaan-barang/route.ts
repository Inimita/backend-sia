import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  listPenerimaan,
  createPenerimaan,
} from "@/modules/master/perusahaan/siklus-pengeluaran/penerimaan-barang/penerimaan-barang.service";

import { requireAuthorization } from "@/lib/auth/authorize";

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

    const data = await listPenerimaan(query);

    return NextResponse.json({
      success: true,
      message: "Daftar penerimaan barang berhasil diambil",
      data,
    });
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Parameter pencarian tidak valid",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    console.error("GET penerimaan barang error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Gagal mengambil daftar penerimaan barang",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuthorization(
      "pengeluaran",
      "receipts:write"
    );

    if (!auth.authorized) return auth.response;

    const body: unknown = await request.json();

    const data = await createPenerimaan(
      body,
      auth.context.id_user
    );

    await writeAuditTrail({
      nama_tabel: "penerimaan_barang",
      rekaman_id: data.penerimaan_id,
      aksi: "CREATE",
      actorId: auth.context.id_user,
      nilai_lama: null,
      nilai_baru: data,
      alasan: "Pencatatan penerimaan barang",
    });

    return NextResponse.json(
      {
        success: true,
        message: "Penerimaan barang berhasil dicatat",
        data,
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Data penerimaan barang tidak valid",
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
      return NextResponse.json(
        { success: false, message: error.message },
        { status: 409 }
      );
    }

    console.error("POST penerimaan barang error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Gagal mencatat penerimaan barang",
      },
      { status: 500 }
    );
  }
}