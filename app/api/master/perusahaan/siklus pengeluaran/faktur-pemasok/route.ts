import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import { requireAuthorization } from "@/lib/auth/authorize";
import {
  createFakturPemasok,
  listFakturPemasok,
} from "@/modules/master/perusahaan/siklus-pengeluaran/faktur-pemasok/faktur-pemasok.service";

export async function GET(request: NextRequest) {
  const auth = await requireAuthorization(
    "pengeluaran",
    "cycle:read",
  );

  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const query = Object.fromEntries(
      request.nextUrl.searchParams.entries(),
    );

    const result = await listFakturPemasok(query);

    return NextResponse.json(
      {
        success: true,
        message: "Daftar faktur pemasok berhasil diambil",
        data: result,
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Parameter pencarian tidak valid",
          errors: error.issues,
        },
        { status: 400 },
      );
    }

    console.error("GET faktur pemasok error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Gagal mengambil daftar faktur pemasok",
      },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuthorization(
    "pengeluaran",
    "invoices:write",
  );

  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const body = await request.json();

    const result = await createFakturPemasok(
      body,
      auth.context.id_user,
    );

    await writeAuditTrail({
      nama_tabel: "faktur_pemasok",
      rekaman_id: result.faktur_id,
      aksi: "CREATE",
      actorId: auth.context.id_user,
      nilai_lama: null,
      nilai_baru: result,
      alasan: "Pencatatan faktur pemasok",
    });

    return NextResponse.json(
      {
        success: true,
        message: "Faktur pemasok berhasil dicatat",
        data: result,
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Data faktur pemasok tidak valid",
          errors: error.issues,
        },
        { status: 400 },
      );
    }

    if (error instanceof SyntaxError) {
      return NextResponse.json(
        {
          success: false,
          message: "Format JSON tidak valid",
        },
        { status: 400 },
      );
    }

    if (error instanceof Error) {
      const notFound =
        error.message === "Pemasok tidak ditemukan";

      const conflict = [
        "Faktur tidak dapat dicatat untuk pemasok yang tidak aktif",
        "Nomor faktur tersebut sudah tercatat untuk pemasok ini",
      ].includes(error.message);

      if (notFound || conflict) {
        return NextResponse.json(
          {
            success: false,
            message: error.message,
          },
          { status: notFound ? 404 : 409 },
        );
      }
    }

    console.error("POST faktur pemasok error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Gagal mencatat faktur pemasok",
      },
      { status: 500 },
    );
  }
}