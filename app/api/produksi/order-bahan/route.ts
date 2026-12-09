
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import { requireAuthorization } from "@/lib/auth/authorize";
import * as service from "@/modules/siklus-pengeluaran/permintaan-bahan/permintaan-bahan.service";

function handleError(error: unknown) {
  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        message: "Validasi data gagal",
        errors: error.issues,
      },
      { status: 400 },
    );
  }

  if (error instanceof SyntaxError) {
    return NextResponse.json(
      { message: "Format JSON tidak valid" },
      { status: 400 },
    );
  }

  const databaseError = error as {
    code?: string;
    message?: string;
  };

  if (databaseError.code === "23505") {
    return NextResponse.json(
      { message: "Nomor atau data FPBB sudah digunakan" },
      { status: 409 },
    );
  }

  if (databaseError.code === "23503") {
    return NextResponse.json(
      { message: "Data bahan atau pengguna tidak ditemukan" },
      { status: 400 },
    );
  }

  console.error("Order Bahan API Error:", error);

  return NextResponse.json(
    { message: "Terjadi kesalahan pada server" },
    { status: 500 },
  );
}

// GET /api/produksi/order-bahan
// Semua pengguna yang memiliki akses baca Siklus Produksi boleh melihat FPBB.
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuthorization(
      "produksi",
      "cycle:read",
    );

    if (!auth.authorized) {
      return auth.response;
    }

    const params = request.nextUrl.searchParams;

    const result = await service.getPermintaanBahan({
      status: params.get("status") ?? undefined,
      pemohon_id: params.get("pemohon_id") ?? undefined,
      limit: params.get("limit") ?? undefined,
      cursor: params.get("cursor") ?? undefined,
    });

    return NextResponse.json(
      {
        message: "Daftar FPBB berhasil diambil",
        data: result,
      },
      { status: 200 },
    );
  } catch (error) {
    return handleError(error);
  }
}

// POST /api/produksi/order-bahan
// Hanya PPIC yang boleh membuat FPBB.
export async function POST(request: NextRequest) {
  const auth = await requireAuthorization("produksi", "ppic:manage");

  if (!auth.authorized) {
    const body = await auth.response.clone().json();

    console.log("FPBB AUTH DEBUG:", {
      authorized: auth.authorized,
      response: body,
    });

    return auth.response;
  }

  try {
    const body = await request.json();

    const data = await service.createPermintaanBahan(
      body,
      auth.context.id_user
    );

    return NextResponse.json(
      {
        message: "FPBB berhasil dibuat",
        data,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("CREATE FPBB ERROR:", error);

    throw error;
  }
}