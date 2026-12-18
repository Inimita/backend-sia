import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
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
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Gagal mengambil data lembur" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuthorization("penggajian", "attendance:write");
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const body = await req.json();
    const data = await absensiService.createLembur(body);
    return NextResponse.json({ data }, { status: 201 });
  } catch (err: any) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: `Validasi gagal: ${err.issues[0]?.path.join(".") ?? ""} ${err.issues[0]?.message ?? ""}`.trim(), details: err.flatten() },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: err.message || "Gagal membuat data lembur" },
      { status: 400 }
    );
  }
}