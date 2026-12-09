import { getPenerimaanById } from "@/modules/master/perusahaan/siklus-pengeluaran/penerimaan-barang/penerimaan-barang.service";
import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  processQc,
} from "@/modules/master/perusahaan/siklus-pengeluaran/penerimaan-barang/penerimaan-barang.service";

import { requireAuthorization } from "@/lib/auth/authorize";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(
  request: NextRequest,
  { params }: RouteContext
) {
  try {
    const auth = await requireAuthorization(
      "pengeluaran",
      "inspections:write"
    );

    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const nilaiLama = await getPenerimaanById(id);
    const body: unknown = await request.json();

    const data = await processQc(
      id,
      body,
      auth.context.id_user
    );

    await writeAuditTrail({
      nama_tabel: "penerimaan_barang",
      rekaman_id: data.penerimaan_id,
      aksi: "UPDATE",
      actorId: auth.context.id_user,
      nilai_lama: nilaiLama,
      nilai_baru: data,
      alasan: "Pemeriksaan kualitas penerimaan barang dan pembaruan stok",
    });

    return NextResponse.json({
      success: true,
      message: "Pemeriksaan kualitas berhasil diproses",
      data,
    });
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Data pemeriksaan kualitas tidak valid",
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
        error.message === "Penerimaan barang tidak ditemukan";

      return NextResponse.json(
        { success: false, message: error.message },
        { status: notFound ? 404 : 409 }
      );
    }

    console.error("POST QC error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Gagal memproses pemeriksaan kualitas",
      },
      { status: 500 }
    );
  }
}