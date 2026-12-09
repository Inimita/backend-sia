import { getPo } from "@/modules/master/perusahaan/siklus-pengeluaran/pesanan-pembelian/pesanan-pembelian.service";
import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextResponse } from "next/server";

import {
  markPoAsSent,
} from "@/modules/master/perusahaan/siklus-pengeluaran/pesanan-pembelian/pesanan-pembelian.service";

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
      "orders:write"
    );

    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const nilaiLama = await getPo(id);
    const data = await markPoAsSent(id);

    await writeAuditTrail({
      nama_tabel: "pesanan_pembelian",
      rekaman_id: data.po_id,
      aksi: "UPDATE",
      actorId: auth.context.id_user,
      nilai_lama: nilaiLama,
      nilai_baru: data,
      alasan: "Pencatatan pengiriman pesanan pembelian",
    });

    return NextResponse.json({
      success: true,
      message: "Pengiriman PO berhasil dicatat",
      data,
    });
  } catch (error: unknown) {
    if (error instanceof Error) {
      const notFound =
        error.message === "Pesanan pembelian tidak ditemukan";

      return NextResponse.json(
        { success: false, message: error.message },
        { status: notFound ? 404 : 409 }
      );
    }

    console.error("POST send PO error:", error);

    return NextResponse.json(
      { success: false, message: "Gagal mencatat pengiriman PO" },
      { status: 500 }
    );
  }
}