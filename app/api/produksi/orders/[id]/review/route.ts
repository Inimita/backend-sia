import { NextRequest, NextResponse } from "next/server";
import * as service from "@/modules/produksi/orders/orders.service";

type Params = { params: Promise<{ id: string }> };

// POST /api/produksi/orders/[id]/review
// Tinjau kebutuhan bahan → status jadi "Menunggu bahan (FPBB)"
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const body = await request.json();
    const planningNote = body.planning_note ?? "";
    const data = await service.reviewMaterials(id, planningNote);
    return NextResponse.json(
      { message: "Kebutuhan bahan berhasil ditinjau", data },
      { status: 200 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Terjadi kesalahan";
    const status = message === "Production order tidak ditemukan" ? 404 : 400;
    return NextResponse.json({ message }, { status });
  }
}
