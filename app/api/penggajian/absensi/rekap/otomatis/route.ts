import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as absensiService from "@/modules/penggajian/absensi/absensi.service";

// POST /api/penggajian/absensi/rekap/otomatis
// Mengisi rekap absensi & lembur seluruh karyawan aktif secara otomatis.
export async function POST(req: NextRequest) {
  const auth = await requireAuthorization("penggajian", "attendance:write");
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const body = await req.json();
    const data = await absensiService.autoRekapBulanan(body);
    return NextResponse.json({ data }, { status: 201 });
  } catch (err: unknown) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Validasi gagal", details: err.flatten() },
        { status: 400 }
      );
    }
    const message =
      err instanceof Error ? err.message : "Gagal mengisi absensi otomatis";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
