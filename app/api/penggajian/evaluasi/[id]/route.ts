import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import * as evaluasiService from "@/modules/penggajian/evaluasi/evaluasi.service";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const evaluasiId = Number(id);
    if (Number.isNaN(evaluasiId)) {
      return NextResponse.json({ error: "ID evaluasi tidak valid" }, { status: 400 });
    }

    const data = await evaluasiService.getEvaluasiById(evaluasiId);
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Data evaluasi tidak ditemukan" },
      { status: 404 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const evaluasiId = Number(id);
    if (Number.isNaN(evaluasiId)) {
      return NextResponse.json({ error: "ID evaluasi tidak valid" }, { status: 400 });
    }

    const body = await req.json();
    const data = await evaluasiService.updateEvaluasi(evaluasiId, body);
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: any) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Validasi gagal", details: err.flatten() },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: err.message || "Gagal memperbarui evaluasi kinerja" },
      { status: 400 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const evaluasiId = Number(id);
    if (Number.isNaN(evaluasiId)) {
      return NextResponse.json({ error: "ID evaluasi tidak valid" }, { status: 400 });
    }

    const data = await evaluasiService.deleteEvaluasi(evaluasiId);
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Gagal menghapus evaluasi kinerja" },
      { status: 400 }
    );
  }
}