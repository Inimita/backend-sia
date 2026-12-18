import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as absensiService from "@/modules/penggajian/absensi/absensi.service";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthorization("penggajian", "attendance:write");
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { id } = await context.params;
    const absensiId = Number(id);
    if (Number.isNaN(absensiId)) {
      return NextResponse.json({ error: "ID absensi tidak valid" }, { status: 400 });
    }

    const body = await req.json();
    const data = await absensiService.verifyAbsensi(absensiId, body);
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: `Validasi gagal: ${err.issues[0]?.path.join(".") ?? ""} ${err.issues[0]?.message ?? ""}`.trim(), details: err.flatten() },
        { status: 400 }
      );
    }
    const message =
      err instanceof Error ? err.message : ((err as { message?: string } | null)?.message ?? "Gagal memverifikasi absensi");
    return NextResponse.json({ error: message }, { status: 400 });
  }
}