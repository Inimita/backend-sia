import { NextRequest, NextResponse } from "next/server";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as service from "@/modules/produksi/batches/batches.service";

type Params = { params: Promise<{ id: string }> };

// PATCH /api/produksi/batches/[id]/gudang
// Body: { asrs_location: string }
export async function PATCH(request: NextRequest, { params }: Params) {
  const auth = await requireAuthorization("produksi", "storage:confirm");
  if (!auth.authorized) return auth.response;

  try {
    const { id } = await params;
    const body = await request.json();
    const data = await service.confirmStorage(Number(id), body);
    return NextResponse.json(
      { message: "Penyimpanan AS/RS berhasil dikonfirmasi", data },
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
