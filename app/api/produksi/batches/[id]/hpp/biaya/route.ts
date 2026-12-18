import { NextRequest, NextResponse } from "next/server";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as service from "@/modules/produksi/batches/batches.service";

type Params = { params: Promise<{ id: string }> };

// GET /api/produksi/batches/[id]/hpp/biaya
// Perkiraan HPP otomatis dari BOM × hasil produksi × harga standar bahan.
export async function GET(_request: NextRequest, { params }: Params) {
  const auth = await requireAuthorization("produksi", "cycle:read");
  if (!auth.authorized) return auth.response;

  try {
    const { id } = await params;
    const data = await service.estimateHppCosts(Number(id));
    return NextResponse.json({ success: true, data }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";
    const status = message === "Batch tidak ditemukan" ? 404 : 400;
    return NextResponse.json({ success: false, message }, { status });
  }
}

// PATCH /api/produksi/batches/[id]/hpp/biaya
// Body { auto: true } menghitung komponen biaya otomatis.
// Finance records material, direct labor, and factory overhead costs.
export async function PATCH(request: NextRequest, { params }: Params) {
  const auth = await requireAuthorization("produksi", "production_costs:review");
  if (!auth.authorized) return auth.response;

  try {
    const { id } = await params;
    const body = await request.json();
    const data = await service.saveHppCosts(Number(id), body);
    return NextResponse.json(
      { success: true, message: "Komponen biaya HPP berhasil disimpan", data },
      { status: 200 },
    );
  } catch (error) {
    const message = error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";
    const status = message === "Batch tidak ditemukan" ? 404 : 400;
    return NextResponse.json({ success: false, message }, { status });
  }
}
