import { NextRequest, NextResponse } from "next/server";
import { requireAnyAuthorization } from "@/lib/auth/authorize";
import * as service from "@/modules/produksi/orders/orders.service";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const auth = await requireAnyAuthorization("produksi", ["cycle:read"], { allowFinance: true });
  if (!auth.authorized) return auth.response;
  try {
    const { id } = await params;
    const data = await service.getOrderById(id);
    return NextResponse.json({ data }, { status: 200 });
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";
    const status = message === "Production order tidak ditemukan" ? 404 : 500;
    return NextResponse.json({ message }, { status });
  }
}

export async function PATCH(request: NextRequest, { params }: Params) {
  const auth = await requireAnyAuthorization("produksi", ["ppic:manage", "production_orders:write"]);
  if (!auth.authorized) return auth.response;
  try {
    const { id } = await params;
    const body = await request.json();
    const data = await service.updateOrder(id, body);
    return NextResponse.json(
      { message: "Production order berhasil diperbarui", data },
      { status: 200 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";
    const status = message === "Production order tidak ditemukan" ? 404 : 400;
    return NextResponse.json({ message }, { status });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const auth = await requireAnyAuthorization("produksi", ["ppic:manage", "production_orders:write"]);
  if (!auth.authorized) return auth.response;
  try {
    const { id } = await params;
    await service.deleteOrder(id);
    return NextResponse.json(
      { message: "Production order berhasil dihapus" },
      { status: 200 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";
    const status = message === "Production order tidak ditemukan" ? 404 : 500;
    return NextResponse.json({ message }, { status });
  }
}
