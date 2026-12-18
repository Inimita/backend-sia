import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireAuthenticatedKaryawan } from "@/lib/auth/authorize";
import { authorizeDuty } from "@/modules/authorization/authorization.service";
import * as evaluasiService from "@/modules/penggajian/evaluasi/evaluasi.service";

function getErrorMessage(err: unknown, fallback: string) {
  return err instanceof Error ? err.message : fallback;
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthenticatedKaryawan();
  if (!auth.authenticated) {
    return auth.response;
  }

  try {
    const { id } = await context.params;
    const evaluasiId = Number(id);
    if (Number.isNaN(evaluasiId)) {
      return NextResponse.json(
        { error: "ID evaluasi tidak valid" },
        { status: 400 }
      );
    }

    const hrAuth = await authorizeDuty(
      auth.authUserId,
      "penggajian",
      "kpi:validate"
    );

    const data = await evaluasiService.getEvaluasiByIdForActor(
      evaluasiId,
      { id_user: auth.id_user, id_karyawan: auth.id_karyawan },
      hrAuth.allowed
    );
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    if (err instanceof evaluasiService.EvaluasiForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    return NextResponse.json(
      { error: getErrorMessage(err, "Data evaluasi tidak ditemukan") },
      { status: 404 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthenticatedKaryawan();
  if (!auth.authenticated) {
    return auth.response;
  }

  try {
    const { id } = await context.params;
    const evaluasiId = Number(id);
    if (Number.isNaN(evaluasiId)) {
      return NextResponse.json(
        { error: "ID evaluasi tidak valid" },
        { status: 400 }
      );
    }

    const body = await req.json();
    const data = await evaluasiService.updateEvaluasi(
      evaluasiId,
      { id_user: auth.id_user, id_karyawan: auth.id_karyawan },
      body
    );
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: `Validasi gagal: ${err.issues[0]?.path.join(".") ?? ""} ${err.issues[0]?.message ?? ""}`.trim(), details: err.flatten() },
        { status: 400 }
      );
    }
    if (err instanceof evaluasiService.EvaluasiForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    return NextResponse.json(
      { error: getErrorMessage(err, "Gagal memperbarui evaluasi kinerja") },
      { status: 400 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthenticatedKaryawan();
  if (!auth.authenticated) {
    return auth.response;
  }

  try {
    const { id } = await context.params;
    const evaluasiId = Number(id);
    if (Number.isNaN(evaluasiId)) {
      return NextResponse.json(
        { error: "ID evaluasi tidak valid" },
        { status: 400 }
      );
    }

    const data = await evaluasiService.deleteEvaluasi(evaluasiId, {
      id_user: auth.id_user,
      id_karyawan: auth.id_karyawan,
    });
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    if (err instanceof evaluasiService.EvaluasiForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    return NextResponse.json(
      { error: getErrorMessage(err, "Gagal menghapus evaluasi kinerja") },
      { status: 400 }
    );
  }
}
