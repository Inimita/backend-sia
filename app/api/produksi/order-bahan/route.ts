
import { NextRequest, NextResponse } from "next/server";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as service from "@/modules/siklus-pengeluaran/permintaan-bahan/permintaan-bahan.service";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuthorization("produksi", "ppic:manage",);
    if (!auth.authorized) {
      return auth.response;
    }

    const searchParams = request.nextUrl.searchParams;

    const data = await service.getPermintaanBahan({
      limit: searchParams.get("limit") ?? 20,
      cursor: searchParams.get("cursor") ?? undefined,
      status: searchParams.get("status") ?? undefined,
    });

    return NextResponse.json(
      {
        success: true,
        message: "Daftar order bahan berhasil diambil",
        data,
      },
      { status: 200 },
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Terjadi kesalahan";

    return NextResponse.json(
      { success: false, message },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuthorization(
      "produksi",
      "production_orders:write",
    );

    if (!auth.authorized) {
      return auth.response;
    }

    const body = await request.json();

    const data = await service.createPermintaanBahan(
      body,
      auth.context.id_user,
    );

    return NextResponse.json(
      {
        success: true,
        message: "Order bahan berhasil dibuat",
        data,
      },
      { status: 201 },
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Terjadi kesalahan";

    return NextResponse.json(
      { success: false, message },
      { status: 400 },
    );
  }
}
