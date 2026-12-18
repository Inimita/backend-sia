import { NextRequest, NextResponse } from "next/server";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as service from "@/modules/produksi/orders/orders.service";

type Params = { params: Promise<{ id: string }> };

// POST /api/produksi/orders/[id]/review
// Tinjau kebutuhan bahan → status jadi "Menunggu bahan (FPBB)"
export async function POST(request: NextRequest, { params }: Params) {
  const auth = await requireAuthorization("produksi", "ppic:manage");
  if (!auth.authorized) return auth.response;

  try {
    const { id } = await params;
    const body = await request.json();
    console.log("REVIEW - id:", id, "body:", body);
    const planningNote = body.planning_note ?? "";
    const data = await service.reviewMaterials(id, planningNote);
    return NextResponse.json(
      { message: "Kebutuhan bahan berhasil ditinjau", data },
      { status: 200 }
    );
  } catch (error: unknown) {
    console.error("REVIEW ERROR:", error);
    const message =
      error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";
    const status = message === "Production order tidak ditemukan" ? 404 : 400;
    return NextResponse.json({ message }, { status });
  }
}
