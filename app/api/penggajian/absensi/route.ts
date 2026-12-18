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
    const status_verifikasi = searchParams.get("status_verifikasi");
    const validStatus =
      status_verifikasi === "Belum Diverifikasi" ||
      status_verifikasi === "Terverifikasi" ||
      status_verifikasi === "Ditolak"
        ? status_verifikasi
        : undefined;

    const data = await absensiService.getAllAbsensi({
      id_karyawan: id_karyawan ? Number(id_karyawan) : undefined,
      status_verifikasi: validStatus,
    });

    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : ((err as { message?: string } | null)?.message ?? "Gagal mengambil data absensi");
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuthorization("penggajian", "attendance:write");
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const body = await req.json();
    const data = await absensiService.createAbsensi(body);
    return NextResponse.json({ data }, { status: 201 });
  } catch (err: unknown) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: `Validasi gagal: ${err.issues[0]?.path.join(".") ?? ""} ${err.issues[0]?.message ?? ""}`.trim(), details: err.flatten() },
        { status: 400 }
      );
    }
    const message =
      err instanceof Error ? err.message : ((err as { message?: string } | null)?.message ?? "Gagal mencatat absensi");
    return NextResponse.json({ error: message }, { status: 400 });
  }
}