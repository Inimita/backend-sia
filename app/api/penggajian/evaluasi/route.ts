import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireAuthenticatedKaryawan } from "@/lib/auth/authorize";
import { authorizeDuty } from "@/modules/authorization/authorization.service";
import * as evaluasiService from "@/modules/penggajian/evaluasi/evaluasi.service";
import type { EvaluasiStatus } from "@/modules/penggajian/evaluasi/evaluasi.types";

function getErrorMessage(err: unknown, fallback: string) {
  return err instanceof Error ? err.message : fallback;
}

export async function GET(req: NextRequest) {
  const auth = await requireAuthenticatedKaryawan();
  if (!auth.authenticated) {
    return auth.response;
  }

  try {
    const hrAuth = await authorizeDuty(
      auth.authUserId,
      "penggajian",
      "kpi:validate"
    );

    const { searchParams } = new URL(req.url);
    const id_karyawan = searchParams.get("id_karyawan");
    const periode_evaluasi = searchParams.get("periode_evaluasi");
    const status = searchParams.get("status");

    const data = await evaluasiService.getAllEvaluasiForActor(
      { id_user: auth.id_user, id_karyawan: auth.id_karyawan },
      hrAuth.allowed,
      {
        id_karyawan: id_karyawan ? Number(id_karyawan) : undefined,
        periode_evaluasi: periode_evaluasi ?? undefined,
        status: (status as EvaluasiStatus | null) ?? undefined,
      }
    );

    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: getErrorMessage(err, "Gagal mengambil data evaluasi kinerja") },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedKaryawan();
  if (!auth.authenticated) {
    return auth.response;
  }

  try {
    const body = await req.json();
    const data = await evaluasiService.createEvaluasi(
      { id_user: auth.id_user, id_karyawan: auth.id_karyawan },
      body
    );
    return NextResponse.json({ data }, { status: 201 });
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
      { error: getErrorMessage(err, "Gagal membuat evaluasi kinerja") },
      { status: 400 }
    );
  }
}
