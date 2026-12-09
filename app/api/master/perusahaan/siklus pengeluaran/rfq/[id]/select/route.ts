import { getAllRfq } from "@/modules/master/perusahaan/siklus-pengeluaran/rfq/rfq.service";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  getRfqById,
  selectPemasok,
} from "@/modules/master/perusahaan/siklus-pengeluaran/rfq/rfq.service";

import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { requireAuthorization } from "@/lib/auth/authorize";

type RouteContext = {
  params: Promise<{ id: string }>;
};

async function getAllRfqForRequest(permintaanId: number) {
  const allItems: Array<Record<string, unknown> & { rfq_id: number }> = [];
  let cursor: number | undefined;

  do {
    const page = await getAllRfq({
      permintaan_id: permintaanId,
      limit: 100,
      ...(cursor !== undefined ? { cursor } : {}),
    });

    allItems.push(
      ...(page.items as Array<Record<string, unknown> & { rfq_id: number }>),
    );

    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);

  return allItems;
}

/**
 * POST /api/master/perusahaan/siklus pengeluaran/rfq/[id]/select
 *
 * Memilih pemasok untuk RFQ yang sudah dievaluasi.
 * Pencatatan audit dilakukan setelah proses pemilihan berhasil.
 */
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
    const body: unknown = await request.json();

    // Ambil semua RFQ pada FPBB sebelum pemilihan.
    const nilaiLama = await getRfqById(id);
    const semuaSebelum = await getAllRfqForRequest(
      nilaiLama.permintaan_id,
    );

    // Jalankan proses pemilihan pemasok sesuai service RFQ.
    const data = await selectPemasok(id, body);

    // Ambil kembali semua RFQ untuk mencatat setiap status yang berubah.
    const semuaSesudah = await getAllRfqForRequest(
      nilaiLama.permintaan_id,
    );
    const sebelumById = new Map(
      semuaSebelum.map((item) => [item.rfq_id, item]),
    );

    for (const nilaiBaru of semuaSesudah) {
      const nilaiSebelum = sebelumById.get(nilaiBaru.rfq_id);

      if (
        nilaiSebelum &&
        JSON.stringify(nilaiSebelum) !== JSON.stringify(nilaiBaru)
      ) {
        await writeAuditTrail({
          nama_tabel: "rfq",
          rekaman_id: nilaiBaru.rfq_id,
          aksi: "UPDATE",
          actorId: auth.context.id_user,
          nilai_lama: nilaiSebelum,
          nilai_baru: nilaiBaru,
          alasan:
            nilaiBaru.rfq_id === data.rfq_id
              ? typeof body === "object" &&
                body !== null &&
                "dasar_pemilihan" in body &&
                typeof body.dasar_pemilihan === "string"
                ? body.dasar_pemilihan
                : "Pemilihan pemasok pada proses RFQ"
              : `Status RFQ diperbarui karena pemasok pada RFQ ${data.rfq_id} dipilih`,
        });
      }
    }

    return NextResponse.json({
      success: true,
      message: "Pemasok berhasil dipilih untuk RFQ",
      data,
    });
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Data pemilihan pemasok tidak valid",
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
        error.message === "RFQ tidak ditemukan" ||
        error.message === "Pemasok tidak ditemukan";

      return NextResponse.json(
        { success: false, message: error.message },
        { status: notFound ? 404 : 409 }
      );
    }

    console.error("POST pemilihan pemasok RFQ error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat memilih pemasok RFQ",
      },
      { status: 500 }
    );
  }
}