import { getRfqById } from "@/modules/master/perusahaan/siklus-pengeluaran/rfq/rfq.service";
import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  evaluateRfq,
} from "@/modules/master/perusahaan/siklus-pengeluaran/rfq/rfq.service";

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
      "rfqs:write"
    );

    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const nilaiLama = await getRfqById(id);
    const body: unknown = await request.json();

    const data = await evaluateRfq(id, body);

    await writeAuditTrail({
      nama_tabel: "rfq",
      rekaman_id: data.rfq_id,
      aksi: "UPDATE",
      actorId: auth.context.id_user,
      nilai_lama: nilaiLama,
      nilai_baru: data,
      alasan: "Evaluasi penawaran RFQ",
    });

    return NextResponse.json({
      success: true,
      message: "Evaluasi RFQ berhasil disimpan",
      data,
    });
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Data evaluasi tidak valid",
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
      const status = error.message === "RFQ tidak ditemukan"
        ? 404
        : 409;

      return NextResponse.json(
        { success: false, message: error.message },
        { status }
      );
    }

    console.error("POST evaluasi RFQ error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengevaluasi RFQ",
      },
      { status: 500 }
    );
  }
}