import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import * as jurnalService from "@/modules/penggajian/jurnal/jurnal.service";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const data = await jurnalService.createJurnalAkrual(body);
    return NextResponse.json({ data }, { status: 201 });
  } catch (err: any) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Validasi gagal", details: err.flatten() },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: err.message || "Gagal membuat jurnal akrual" },
      { status: 400 }
    );
  }
}