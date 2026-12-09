
import { NextRequest, NextResponse } from "next/server";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as service from "@/modules/produksi/orders/orders.service";

type Params = {
  params: Promise<{ id: string }>;
};

// POST /api/produksi/orders/[id]/rilis
export async function POST(
  request: NextRequest,
  { params }: Params,
) {
  const auth = await requireAuthorization("produksi", "production_orders:write");
  if (!auth.authorized) return auth.response;

  try {
    const { id } = await params;

    const data = await service.releaseOrder(id);

    return NextResponse.json(
      {
        success: true,
        message: "Order berhasil dirilis ke produksi",
        data,
      },
      { status: 200 },
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : "Terjadi kesalahan";

    const status =
      message === "Production order tidak ditemukan"
        ? 404
        : 400;

    return NextResponse.json(
      {
        success: false,
        message,
      },
      { status },
    );
  }
}
