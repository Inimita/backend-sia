import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  getPermintaanBahan,
  createPermintaanBahan,
} from "@/modules/master/perusahaan/siklus-pengeluaran/permintaan-bahan/permintaan-bahan.service";

import { requireAuthorization } from "@/lib/auth/authorize";

// GET: Mengambil daftar permintaan bahan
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

    const data = await getPermintaanBahan(query);

    return NextResponse.json(
      {
        success: true,
        message: "Daftar permintaan bahan berhasil diambil",
        data,
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Parameter permintaan bahan tidak valid",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    console.error("GET permintaan bahan error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil permintaan bahan",
      },
      { status: 500 }
    );
  }
}

// POST: Membuat permintaan bahan
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuthorization(
      "pengeluaran",
      "requests:write"
    );

    if (!auth.authorized) {
      return auth.response;
    }

    const body: unknown = await request.json();

    const data = await createPermintaanBahan(
      body,
      auth.context.id_user
    );

    await writeAuditTrail({
      nama_tabel: "permintaan_bahan",
      rekaman_id: data.permintaan_id,
      aksi: "CREATE",
      actorId: auth.context.id_user,
      nilai_lama: null,
      nilai_baru: data,
      alasan: "Pembuatan permintaan bahan",
    });

    return NextResponse.json(
      {
        success: true,
        message: "Permintaan bahan berhasil dibuat",
        data,
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Data permintaan bahan tidak valid",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    if (error instanceof SyntaxError) {
      return NextResponse.json(
        {
          success: false,
          message: "Format JSON tidak valid",
        },
        { status: 400 }
      );
    }

    if (
      error instanceof Error &&
      error.message.includes("tidak ditemukan")
    ) {
      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: 422 }
      );
    }

    console.error("POST permintaan bahan error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat membuat permintaan bahan",
      },
      { status: 500 }
    );
  }
}