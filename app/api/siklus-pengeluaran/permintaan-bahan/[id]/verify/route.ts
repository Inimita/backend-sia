
import { getPermintaanBahanById, verifyPermintaanBahan } from "@/modules/siklus-pengeluaran/permintaan-bahan/permintaan-bahan.service";
import { writeAuditTrail } from "@/modules/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import { requireAuthorization } from "@/lib/auth/authorize";

type RouteContext = {
  params: Promise<{ id: string }>;
};

// POST: Memverifikasi permintaan bahan
export async function POST(
  request: NextRequest,
  { params }: RouteContext
) {
  try {
    const auth = await requireAuthorization(
      "pengeluaran",
      "requests:verify"
    );

    if (!auth.authorized) {
      return auth.response;
    }

    const { id } = await params;
    const requestId = Number(id);

    // Validasi ID dari parameter URL
    if (
      !Number.isSafeInteger(requestId) ||
      requestId <= 0
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "ID permintaan bahan tidak valid",
        },
        { status: 400 }
      );
    }

    const nilaiLama = await getPermintaanBahanById(requestId);
    const body: unknown = await request.json();

    const data = await verifyPermintaanBahan(
      requestId,
      auth.context.id_user,
      body
    );

    await writeAuditTrail({
      nama_tabel: "permintaan_bahan",
      rekaman_id: data.permintaan_id,
      aksi: "UPDATE",
      actorId: auth.context.id_user,
      nilai_lama: nilaiLama,
      nilai_baru: data,
      alasan: "Verifikasi permintaan bahan oleh Gudang",
    });

    return NextResponse.json(
      {
        success: true,
        message: "Permintaan bahan berhasil diverifikasi",
        data,
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Data verifikasi tidak valid",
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

    if (
      error instanceof Error &&
      error.message === "Permintaan bahan tidak ditemukan"
    ) {
      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: 404 }
      );
    }

    if (error instanceof Error) {
      const conflictMessages = [
        "Hanya FPBB yang menunggu verifikasi Gudang yang dapat diverifikasi",
        "Semua detail bahan harus diperiksa dalam satu proses verifikasi",
        "FPBB tidak memiliki detail bahan",
      ];

      if (
        conflictMessages.includes(error.message) ||
        error.message.includes("bukan bagian dari FPBB")
      ) {
        return NextResponse.json(
          {
            success: false,
            message: error.message,
          },
          { status: 409 }
        );
      }
    }

    console.error("POST verifikasi permintaan bahan error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat memverifikasi permintaan bahan",
      },
      { status: 500 }
    );
  }
}
