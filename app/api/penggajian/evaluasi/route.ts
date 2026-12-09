import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import * as evaluasiService from "@/modules/penggajian/evaluasi/evaluasi.service";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id_karyawan = searchParams.get("id_karyawan");
    const periode_evaluasi = searchParams.get("periode_evaluasi");

    const data = await evaluasiService.getAllEvaluasi({
      id_karyawan: id_karyawan ? Number(id_karyawan) : undefined,
      periode_evaluasi: periode_evaluasi ?? undefined,
    });

    return NextResponse.json({ data }, { status: 200 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Gagal mengambil data evaluasi kinerja" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const data = await evaluasiService.createEvaluasi(body);
    return NextResponse.json({ data }, { status: 201 });
  } catch (err: any) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Validasi gagal", details: err.flatten() },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: err.message || "Gagal membuat evaluasi kinerja" },
      { status: 400 }
    );
  }
}