import { NextRequest, NextResponse } from "next/server";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as jurnalService from "@/modules/penggajian/jurnal/jurnal.service";

export async function PATCH(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthorization("penggajian", "journals:post");
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { id } = await context.params;
    const jurnalId = Number(id);
    if (Number.isNaN(jurnalId)) {
      return NextResponse.json({ error: "ID jurnal tidak valid" }, { status: 400 });
    }

    const data = await jurnalService.postJurnal(jurnalId);
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : ((err as { message?: string } | null)?.message ?? "Gagal memposting jurnal");
    return NextResponse.json({ error: message }, { status: 400 });
  }
}