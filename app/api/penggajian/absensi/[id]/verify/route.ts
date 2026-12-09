import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import * as absensiService from "@/modules/penggajian/absensi/absensi.service";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const absensiId = Number(id);
    if (Number.isNaN(absensiId)) {
      return NextResponse.json({ error: "ID absensi tidak valid" }, { status: 400 });
    }

    const body = await req.json();
    const data = await absensiService.verifyAbsensi(absensiId, body);
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: any) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Validasi gagal", details: err.flatten() },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: err.message || "Gagal memverifikasi absensi" },
      { status: 400 }
    );
  }
}