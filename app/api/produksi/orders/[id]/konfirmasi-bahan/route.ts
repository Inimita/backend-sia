import { NextRequest, NextResponse } from "next/server";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as service from "@/modules/produksi/orders/orders.service";

type Params = { params: Promise<{ id: string }> };

// POST /api/produksi/orders/[id]/konfirmasi-bahan
// Warehouse (Pengeluaran, requests:verify) confirms material availability (ACC FPBB) and handover to production.
export async function POST(request: NextRequest, { params }: Params) {
  const auth = await requireAuthorization("pengeluaran", "requests:verify");
  if (!auth.authorized) return auth.response;

  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const data = await service.confirmMaterials(
      id,
      typeof body.planning_note === "string" ? body.planning_note : "",
    );
    return NextResponse.json(
      { success: true, message: "Bahan dikonfirmasi PPIC dan siap diserahkan ke produksi", data },
      { status: 200 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : ((error as { message?: string } | null)?.message ?? "Terjadi kesalahan");
    const status = message === "Production order tidak ditemukan" ? 404 : 400;
    return NextResponse.json({ success: false, message }, { status });
  }
}
