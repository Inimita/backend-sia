import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import * as jurnalService from "@/modules/penggajian/jurnal/jurnal.service";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const params = Object.fromEntries(searchParams.entries());

    const data = await jurnalService.getAllLaporan(
      Object.keys(params).length > 0 ? (params as any) : undefined
    );

    return NextResponse.json({ data }, { status: 200 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Gagal mengambil laporan penggajian" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const data = await jurnalService.createLaporan(body);
    return NextResponse.json({ data }, { status: 201 });
  } catch (err: any) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Validasi gagal", details: err.flatten() },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: err.message || "Gagal membuat laporan penggajian" },
      { status: 400 }
    );
  }
}