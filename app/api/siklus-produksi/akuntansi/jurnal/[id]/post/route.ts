import { NextResponse } from "next/server";

import { requireNonFinanceMutationAuthorization } from "@/lib/auth/authorize";
import { writeAuditTrail } from "@/modules/siklus-pengeluaran/audit-trail/audit-trail.writer";
import {
  JurnalProduksiConflictError,
  JurnalProduksiNotFoundError,
  JurnalProduksiValidationError,
  postJurnalProduksi,
} from "@/modules/produksi/akuntansi/jurnal.service";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(_request: Request, context: RouteContext) {
  try {
    const auth = await requireNonFinanceMutationAuthorization(
      "produksi",
      "journals:post",
    );
    if (!auth.authorized) return auth.response;

    const { id } = await context.params;
    const jurnalId = Number(id);

    if (!Number.isSafeInteger(jurnalId) || jurnalId <= 0) {
      return NextResponse.json(
        { success: false, message: "ID jurnal tidak valid." },
        { status: 400 },
      );
    }

    const actorId = auth.context.id_user;
    const data = await postJurnalProduksi(jurnalId, actorId);

    await writeAuditTrail({
      nama_tabel: "jurnal",
      rekaman_id: data.jurnal_id,
      aksi: "POST",
      actorId,
      nilai_baru: data,
    });

    return NextResponse.json(
      {
        success: true,
        message: "Jurnal produksi berhasil diposting.",
        data,
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof JurnalProduksiValidationError) {
      return NextResponse.json(
        { success: false, message: error.message },
        { status: 400 },
      );
    }

    if (error instanceof JurnalProduksiNotFoundError) {
      return NextResponse.json(
        { success: false, message: error.message },
        { status: 404 },
      );
    }

    if (error instanceof JurnalProduksiConflictError) {
      return NextResponse.json(
        { success: false, message: error.message },
        { status: 409 },
      );
    }

    console.error("[POST_JURNAL_PRODUKSI]", error);
    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat memposting jurnal produksi.",
      },
      { status: 500 },
    );
  }
}
