import { NextResponse } from "next/server";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as service from "@/modules/produksi/bom/bom.service";

// GET /api/produksi/bahan: master bahan (kode MRP, satuan, stok) untuk BOM & FPBB.
export async function GET() {
  const auth = await requireAuthorization("produksi", "cycle:read");
  if (!auth.authorized) return auth.response;

  try {
    const data = await service.getBahan();
    return NextResponse.json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";
    return NextResponse.json({ success: false, message }, { status: 500 });
  }
}
