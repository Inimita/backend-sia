import { NextRequest, NextResponse } from "next/server";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as service from "@/modules/produksi/batches/batches.service";

type Params = { params: Promise<{ id: string }> };

// PATCH /api/produksi/batches/[id]/hasil
// Catat hasil produksi → status batch jadi "Menunggu QC"
export async function PATCH(request: NextRequest, { params }: Params) {
  const auth = await requireAuthorization("produksi", "batches:write");
  if (!auth.authorized) return auth.response;

  try {
    const { id } = await params;
    const body = await request.json();
    const data = await service.recordHasil(Number(id), body);
    return NextResponse.json(
      { message: "Hasil produksi berhasil dicatat", data },
      { status: 200 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";
    const status = message === "Batch tidak ditemukan" ? 404 : 400;
    return NextResponse.json({ message }, { status });
  }
}
