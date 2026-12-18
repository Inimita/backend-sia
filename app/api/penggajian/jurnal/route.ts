import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as jurnalService from "@/modules/penggajian/jurnal/jurnal.service";

export async function GET(req: NextRequest) {
  const auth = await requireAuthorization("penggajian", "cycle:read");
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { searchParams } = new URL(req.url);
    const status_posting = searchParams.get("status_posting");

    const data = await jurnalService.getAllJurnal({
      status_posting:
        status_posting === "Draft" || status_posting === "Posted"
          ? status_posting
          : undefined,
    });

    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : ((err as { message?: string } | null)?.message ?? "Gagal mengambil data jurnal");
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuthorization("penggajian", "journals:post");
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const body = await req.json();
    const data = await jurnalService.createJurnal(body);
    return NextResponse.json({ data }, { status: 201 });
  } catch (err: unknown) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: `Validasi gagal: ${err.issues[0]?.path.join(".") ?? ""} ${err.issues[0]?.message ?? ""}`.trim(), details: err.flatten() },
        { status: 400 }
      );
    }
    const message = err instanceof Error ? err.message : ((err as { message?: string } | null)?.message ?? "Gagal membuat jurnal");
    return NextResponse.json({ error: message }, { status: 400 });
  }
}