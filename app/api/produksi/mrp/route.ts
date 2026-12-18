import { NextResponse } from "next/server";
import { requireAnyAuthorization } from "@/lib/auth/authorize";
import * as service from "@/modules/produksi/mrp/mrp.service";

// GET /api/produksi/mrp
// Ringkasan kebutuhan bahan baku vs stok tersedia
export async function GET() {
  const auth = await requireAnyAuthorization("produksi", ["cycle:read"]);
  if (!auth.authorized) return auth.response;
  try {
    const data = await service.getMrpSummary();
    return NextResponse.json({ data }, { status: 200 });
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";
    return NextResponse.json({ message }, { status: 500 });
  }
}
