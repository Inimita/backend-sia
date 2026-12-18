import { NextRequest, NextResponse } from "next/server";
import { requireAnyAuthorization } from "@/lib/auth/authorize";
import * as service from "@/modules/produksi/batches/batches.service";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const auth = await requireAnyAuthorization("produksi", ["cycle:read"], { allowFinance: true });
  if (!auth.authorized) return auth.response;
  try {
    const { id } = await params;
    const data = await service.getBatchById(Number(id));
    return NextResponse.json({ data }, { status: 200 });
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";
    const status = message === "Batch tidak ditemukan" ? 404 : 500;
    return NextResponse.json({ message }, { status });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const auth = await requireAnyAuthorization("produksi", ["batches:write"]);
  if (!auth.authorized) return auth.response;
  try {
    const { id } = await params;
    await service.deleteBatch(Number(id));
    return NextResponse.json(
      { message: "Batch berhasil dihapus" },
      { status: 200 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";
    const status = message === "Batch tidak ditemukan" ? 404 : 500;
    return NextResponse.json({ message }, { status });
  }
}
