import { writeAuditTrail } from "@/modules/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  listJurnal,
  createJurnal,
} from "@/modules/siklus-pengeluaran/akuntansi/akuntansi.service";

import {
  requireAuthorization,
  requireSystemAdmin,
} from "@/lib/auth/authorize";

// GET: Mengambil daftar jurnal
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuthorization("pengeluaran", "cycle:read");

    if (!auth.authorized) {
      return auth.response;
    }

    const query = Object.fromEntries(
      request.nextUrl.searchParams.entries()
    );

    const data = await listJurnal(query);

    return NextResponse.json(
      {
        success: true,
        message: "Daftar jurnal berhasil diambil",
        data,
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    console.error("GET JURNAL ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil daftar jurnal",
      },
      { status: 500 }
    );
  }
}

// POST: Membuat jurnal baru
export async function POST(request: NextRequest) {
  try {
    const auth = await requireSystemAdmin();

    if (!auth.authorized) {
      return auth.response;
    }

    const body = await request.json();

    const data = await createJurnal(body, auth.id_user);

    await writeAuditTrail({
      nama_tabel: "jurnal",
      rekaman_id: data.jurnal_id,
      aksi: "CREATE",
      actorId: auth.id_user,
      nilai_lama: null,
      nilai_baru: data,
      alasan: "Pembuatan jurnal akuntansi",
    });

    return NextResponse.json(
      {
        success: true,
        message: "Jurnal berhasil dibuat",
        data,
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Data jurnal tidak valid",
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

    if (error instanceof Error) {
      if (error.message === "Jurnal untuk sumber transaksi tersebut sudah ada") {
        return NextResponse.json(
          { success: false, message: error.message },
          { status: 409 }
        );
      }

      const businessErrors = [
        "Identitas pengguna tidak valid",
        "Satu atau lebih akun jurnal tidak ditemukan",
        "Satu detail jurnal tidak boleh memiliki debit dan kredit sekaligus",
        "Setiap detail jurnal harus memiliki debit atau kredit",
        "Jurnal tidak seimbang: total debit harus sama dengan total kredit",
        "Total jurnal melebihi batas NUMERIC(18,2)",
        "Format nilai uang tidak valid",
      ];

      if (businessErrors.includes(error.message)) {
        return NextResponse.json(
          { success: false, message: error.message },
          { status: 400 }
        );
      }
    }

    console.error("POST JURNAL ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat membuat jurnal",
      },
      { status: 500 }
    );
  }
}