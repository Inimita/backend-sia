import { getRfqById } from "@/modules/master/perusahaan/siklus-pengeluaran/rfq/rfq.service";
import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextResponse } from "next/server";

import {
  markRfqAsSent,
} from "@/modules/master/perusahaan/siklus-pengeluaran/rfq/rfq.service";

import { requireAuthorization } from "@/lib/auth/authorize";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(
  _request: Request,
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
    const data = await markRfqAsSent(id);

    await writeAuditTrail({
      nama_tabel: "rfq",
      rekaman_id: data.rfq_id,
      aksi: "UPDATE",
      actorId: auth.context.id_user,
      nilai_lama: nilaiLama,
      nilai_baru: data,
      alasan: "Pencatatan pengiriman RFQ kepada pemasok",
    });

    return NextResponse.json({
      success: true,
      message: "RFQ berhasil ditandai telah dikirim",
      data,
    });
  } catch (error: unknown) {
    if (error instanceof Error) {
      const status = error.message === "RFQ tidak ditemukan"
        ? 404
        : 409;

      return NextResponse.json(
        { success: false, message: error.message },
        { status }
      );
    }

    console.error("POST kirim RFQ error:", error);

    return NextResponse.json(
      { success: false, message: "Terjadi kesalahan saat mengirim RFQ" },
      { status: 500 }
    );
  }
}