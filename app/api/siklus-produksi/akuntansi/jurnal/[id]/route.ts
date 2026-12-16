import { NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  requireFinanceCycleRead,
  requireNonFinanceMutationAuthorization,
} from "@/lib/auth/authorize";
import { writeAuditTrail } from "@/modules/siklus-pengeluaran/audit-trail/audit-trail.writer";
import {
  createJurnalProduksiSchema,
  getJurnalProduksiById,
  JurnalProduksiConflictError,
  JurnalProduksiNotFoundError,
  JurnalProduksiValidationError,
  updateDraftJurnalProduksi,
} from "@/modules/produksi/akuntansi/jurnal.service";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(_request: Request, context: RouteContext) {
  try {
    const auth = await requireFinanceCycleRead("produksi", "journals:read");
    if (!auth.authorized) return auth.response;

    const { id } = await context.params;
    const jurnalId = Number(id);

    if (!Number.isSafeInteger(jurnalId) || jurnalId <= 0) {
      return NextResponse.json(
        { success: false, message: "ID jurnal tidak valid." },
        { status: 400 },
      );
    }

    const data = await getJurnalProduksiById(jurnalId);

    return NextResponse.json(
      {
        success: true,
        message: "Jurnal produksi berhasil diambil.",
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

    console.error("[GET_JURNAL_PRODUKSI_BY_ID]", error);
    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil jurnal produksi.",
      },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const auth = await requireNonFinanceMutationAuthorization(
      "produksi",
      "journals:write",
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

    let body: unknown;
    try {
      body = await request.json();
    } catch (error) {
      if (error instanceof SyntaxError) {
        return NextResponse.json(
          { success: false, message: "Format JSON tidak valid." },
          { status: 400 },
        );
      }

      throw error;
    }

    const parsedBody = createJurnalProduksiSchema.safeParse(body);
    if (!parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          message: parsedBody.error.issues
            .map((issue) => issue.message)
            .join("; "),
        },
        { status: 400 },
      );
    }

    const actorId = auth.context.id_user;
    const data = await updateDraftJurnalProduksi(jurnalId, parsedBody.data);

    await writeAuditTrail({
      nama_tabel: "jurnal",
      rekaman_id: data.jurnal_id,
      aksi: "UPDATE",
      actorId,
      nilai_baru: data,
    });

    return NextResponse.json(
      {
        success: true,
        message: "Draft jurnal produksi berhasil diperbarui.",
        data,
      },
      { status: 200 },
    );
  } catch (error) {
    if (
      error instanceof ZodError ||
      error instanceof JurnalProduksiValidationError
    ) {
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

    console.error("[PATCH_JURNAL_PRODUKSI]", error);
    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat memperbarui jurnal produksi.",
      },
      { status: 500 },
    );
  }
}
