import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  listPo,
  createPo,
} from "@/modules/master/perusahaan/siklus-pengeluaran/pesanan-pembelian/pesanan-pembelian.service";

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

    const data = await listPo(query);

    return NextResponse.json({
      success: true,
      message: "Daftar PO berhasil diambil",
      data,
    });
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Parameter pencarian PO tidak valid",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    console.error("GET PO error:", error);

    return NextResponse.json(
      { success: false, message: "Gagal mengambil daftar PO" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuthorization(
      "pengeluaran",
      "orders:write"
    );

    if (!auth.authorized) return auth.response;

    const body: unknown = await request.json();

    const data = await createPo(
      body,
      auth.context.id_user
    );

    await writeAuditTrail({
      nama_tabel: "pesanan_pembelian",
      rekaman_id: data.po_id,
      aksi: "CREATE",
      actorId: auth.context.id_user,
      nilai_lama: null,
      nilai_baru: data,
      alasan: "Pembuatan pesanan pembelian",
    });

    return NextResponse.json(
      {
        success: true,
        message: "Pesanan pembelian berhasil dibuat",
        data,
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Data pesanan pembelian tidak valid",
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
      const notFound =
        error.message.includes("tidak ditemukan");

      return NextResponse.json(
        { success: false, message: error.message },
        { status: notFound ? 404 : 409 }
      );
    }

    console.error("POST PO error:", error);

    return NextResponse.json(
      { success: false, message: "Gagal membuat pesanan pembelian" },
      { status: 500 }
    );
  }
}