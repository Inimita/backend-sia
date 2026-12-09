import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  listGrupAkun,
  createGrupAkun,
} from "@/modules/master/perusahaan/siklus-pengeluaran/akuntansi/akuntansi.service";

import {
  requireAuthorization,
  requireSystemAdmin,
} from "@/lib/auth/authorize";

// GET: Mengambil daftar grup akun
export async function GET(_request: NextRequest) {
  try {
    const auth = await requireAuthorization(
      "pengeluaran",
      "cycle:read"
    );

    if (!auth.authorized) {
      return auth.response;
    }

    const data = await listGrupAkun();

    return NextResponse.json(
      {
        success: true,
        message: "Daftar grup akun berhasil diambil",
        data,
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    console.error("GET GRUP AKUN ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil daftar grup akun",
      },
      { status: 500 }
    );
  }
}

// POST: Membuat grup akun
export async function POST(request: NextRequest) {
  try {
    const auth = await requireSystemAdmin();

    if (!auth.authorized) {
      return auth.response;
    }

    const body = await request.json();
    const data = await createGrupAkun(body);

    await writeAuditTrail({
      nama_tabel: "grup_akun",
      rekaman_id: data.grup_akun_id,
      aksi: "CREATE",
      actorId: auth.id_user,
      nilai_lama: null,
      nilai_baru: data,
      alasan: "Pembuatan grup akun",
    });

    return NextResponse.json(
      {
        success: true,
        message: "Grup akun berhasil dibuat",
        data,
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Validasi data grup akun gagal",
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

    console.error("POST GRUP AKUN ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat membuat grup akun",
      },
      { status: 500 }
    );
  }
}