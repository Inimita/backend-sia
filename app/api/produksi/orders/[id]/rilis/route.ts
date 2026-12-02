import { NextRequest, NextResponse } from "next/server";
import * as service from "@/modules/produksi/orders/orders.service";

type Params = { params: Promise<{ id: string }> };

// POST /api/produksi/orders/[id]/rilis
// Rilis order ke produksi → status jadi "Dirilis ke produksi"
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const body = await request.json();
    const batchNumber = body.batch_number;
    if (!batchNumber) {
      return NextResponse.json(
        { message: "batch_number wajib diisi" },
        { status: 400 }
      );
    }
    const data = await service.releaseOrder(id, batchNumber);
    return NextResponse.json(
      { message: "Order berhasil dirilis ke produksi", data },
      { status: 200 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Terjadi kesalahan";
    const status = message === "Production order tidak ditemukan" ? 404 : 400;
    return NextResponse.json({ message }, { status });
  }
}
