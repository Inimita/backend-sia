import { getPo } from "@/modules/master/perusahaan/siklus-pengeluaran/pesanan-pembelian/pesanan-pembelian.service";
import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  decidePo,
} from "@/modules/master/perusahaan/siklus-pengeluaran/pesanan-pembelian/pesanan-pembelian.service";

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
      "approvals:decide"
    );

    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const nilaiLama = await getPo(id);
    const body: unknown = await request.json();

    const data = await decidePo(
      id,
      body,
      auth.context.id_user
    );

    await writeAuditTrail({
      nama_tabel: "pesanan_pembelian",
      rekaman_id: data.po_id,
      aksi: "UPDATE",
      actorId: auth.context.id_user,
      nilai_lama: nilaiLama,
      nilai_baru: data,
      alasan: "Keputusan persetujuan pesanan pembelian",
    });

    return NextResponse.json({
      success: true,
      message: "Keputusan persetujuan PO berhasil disimpan",
      data,
    });
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Data persetujuan tidak valid",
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
        error.message === "Pesanan pembelian tidak ditemukan";

      return NextResponse.json(
        { success: false, message: error.message },
        { status: notFound ? 404 : 409 }
      );
    }

    console.error("POST approval PO error:", error);

    return NextResponse.json(
      { success: false, message: "Gagal memproses persetujuan PO" },
      { status: 500 }
    );
  }
}