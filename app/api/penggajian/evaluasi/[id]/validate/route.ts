import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as evaluasiService from "@/modules/penggajian/evaluasi/evaluasi.service";

function getErrorMessage(err: unknown, fallback: string) {
  return err instanceof Error ? err.message : fallback;
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthorization("penggajian", "kpi:validate");
  if (!auth.authorized) {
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

    const actor = await evaluasiService.resolveValidatorKaryawan(
      auth.context.id_user
    );
    const rawBody = await req.text();
    const body = rawBody ? JSON.parse(rawBody) : {};
    const data = await evaluasiService.validateEvaluasi(evaluasiId, actor, body);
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
      { error: getErrorMessage(err, "Gagal memvalidasi evaluasi kinerja") },
      { status: 400 }
    );
  }
}
