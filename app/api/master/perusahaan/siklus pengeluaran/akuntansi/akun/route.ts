import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  listAkun,
  createAkun,
} from "@/modules/master/perusahaan/siklus-pengeluaran/akuntansi/akuntansi.service";

import {
  requireAuthorization,
  requireSystemAdmin,
} from "@/lib/auth/authorize";

// GET: Mengambil seluruh daftar akun
export async function GET(_request: NextRequest) {
  try {
    const auth = await requireAuthorization(
      "pengeluaran",
      "cycle:read"
    );

    if (!auth.authorized) {
      return auth.response;
    }

    const data = await listAkun();

    return NextResponse.json(
      {
        success: true,
        message: "Daftar akun berhasil diambil",
        data,
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    console.error("GET AKUN ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil daftar akun",
      },
      { status: 500 }
    );
  }
}

// POST: Membuat akun baru
export async function POST(request: NextRequest) {
  try {
    const auth = await requireSystemAdmin();

    if (!auth.authorized) {
      return auth.response;
    }

    const body = await request.json();
    const data = await createAkun(body);

    await writeAuditTrail({
      nama_tabel: "akun",
      rekaman_id: data.akun_id,
      aksi: "CREATE",
      actorId: auth.id_user,
      nilai_lama: null,
      nilai_baru: data,
      alasan: "Pembuatan akun pada bagan akun",
    });

    return NextResponse.json(
      {
        success: true,
        message: "Akun berhasil dibuat",
        data,
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Validasi data akun gagal",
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
      error.message === "Grup akun tidak ditemukan"
    ) {
      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: 404 }
      );
    }

    console.error("POST AKUN ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat membuat akun",
      },
      { status: 500 }
    );
  }
}