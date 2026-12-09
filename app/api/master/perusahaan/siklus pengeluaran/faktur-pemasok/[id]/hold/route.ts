import { getFakturPemasokById } from "@/modules/master/perusahaan/siklus-pengeluaran/faktur-pemasok/faktur-pemasok.service";
import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import { requireAuthorization } from "@/lib/auth/authorize";
import { holdFakturPemasok } from "@/modules/master/perusahaan/siklus-pengeluaran/faktur-pemasok/faktur-pemasok.service";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(
  request: NextRequest,
  context: RouteContext,
) {
  const auth = await requireAuthorization(
    "pengeluaran",
    "invoices:write",
  );

  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { id } = await context.params;
    const nilaiLama = await getFakturPemasokById(id);
    const body = await request.json();

    const result = await holdFakturPemasok(id, body);

    await writeAuditTrail({
      nama_tabel: "faktur_pemasok",
      rekaman_id: result.faktur_id,
      aksi: "UPDATE",
      actorId: auth.context.id_user,
      nilai_lama: nilaiLama,
      nilai_baru: result,
      alasan: "Faktur pemasok ditahan",
    });

    return NextResponse.json(
      {
        success: true,
        message: "Faktur pemasok berhasil ditahan",
        data: result,
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Data penahanan faktur tidak valid",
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
        error.message === "Faktur pemasok tidak ditemukan";

      const conflict = [
        "Hanya faktur yang menunggu pencocokan yang dapat ditahan",
        "Faktur gagal ditahan karena statusnya telah berubah",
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

    console.error("POST hold faktur pemasok error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Gagal menahan faktur pemasok",
      },
      { status: 500 },
    );
  }
}