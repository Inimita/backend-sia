import { NextRequest, NextResponse } from "next/server";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as absensiService from "@/modules/penggajian/absensi/absensi.service";

export async function GET(req: NextRequest) {
  const auth = await requireAuthorization("penggajian", "cycle:read");
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { searchParams } = new URL(req.url);
    const id_karyawan = searchParams.get("id_karyawan");
    const data = await absensiService.getAllLembur(
      id_karyawan ? Number(id_karyawan) : undefined
    );
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : ((err as { message?: string } | null)?.message ?? "Gagal mengambil data lembur");
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
