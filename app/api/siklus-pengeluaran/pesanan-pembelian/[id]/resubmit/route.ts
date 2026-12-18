
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  getPo,
  resubmitPo,
} from "@/modules/siklus-pengeluaran/pesanan-pembelian/pesanan-pembelian.service";

import { writeAuditTrail } from "@/modules/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { requireAuthorization } from "@/lib/auth/authorize";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(
  request: NextRequest,
  { params }: RouteContext,
) {
  try {
    const auth = await requireAuthorization(
      "pengeluaran",
      "orders:write",
    );

    if (!auth.authorized) {
      return auth.response;
    }

    const { id } = await params;
    const nilaiLama = await getPo(id);
    const body: unknown = await request.json();

    const data = await resubmitPo(
      id,
      body,
      auth.context.id_user,
    );

    await writeAuditTrail({
      nama_tabel: "pesanan_pembelian",
      rekaman_id: data.po_id,
      aksi: "UPDATE",
      actorId: auth.context.id_user,
      nilai_lama: nilaiLama,
      nilai_baru: data,
      alasan: "Pengajuan ulang PO setelah revisi",
    });

    return NextResponse.json({
      success: true,
      message: "PO berhasil diajukan ulang",
      data,
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Data pengajuan ulang tidak valid",
          errors: error.issues,
        },
        { status: 400 },
      );
    }

    return NextResponse.json(
      {
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Gagal mengajukan ulang PO",
      },
      { status: 400 },
    );
  }
}
