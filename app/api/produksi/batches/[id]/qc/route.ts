import { NextRequest, NextResponse } from "next/server";
import * as service from "@/modules/produksi/batches/batches.service";

type Params = { params: Promise<{ id: string }> };

// PATCH /api/produksi/batches/[id]/qc
// Body: { action: "rilis" | "tahan", qc_note?, hold_reason? }
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const body = await request.json();
    const data = await service.processQc(Number(id), body);
    const message =
      body.action === "rilis"
        ? "Batch berhasil dirilis QC"
        : "Batch berhasil ditahan (Hold)";
    return NextResponse.json({ message, data }, { status: 200 });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Terjadi kesalahan";
    const status = message === "Batch tidak ditemukan" ? 404 : 400;
    return NextResponse.json({ message }, { status });
  }
}
