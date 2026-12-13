import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedKaryawan } from "@/lib/auth/authorize";
import * as evaluasiService from "@/modules/penggajian/evaluasi/evaluasi.service";

function getErrorMessage(err: unknown, fallback: string) {
  return err instanceof Error ? err.message : fallback;
}

export async function POST(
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

    const data = await evaluasiService.submitEvaluasi(evaluasiId, {
      id_user: auth.id_user,
      id_karyawan: auth.id_karyawan,
    });
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    if (err instanceof evaluasiService.EvaluasiForbiddenError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    return NextResponse.json(
      { error: getErrorMessage(err, "Gagal submit evaluasi kinerja") },
      { status: 400 }
    );
  }
}
