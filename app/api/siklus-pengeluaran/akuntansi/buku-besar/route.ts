
import { NextRequest, NextResponse } from "next/server";

import * as akuntansiRepository from "@/modules/siklus-pengeluaran/akuntansi/akuntansi.repository";

import { requireAuthorization } from "@/lib/auth/authorize";

// GET: Mengambil seluruh catatan buku besar
export async function GET(_request: NextRequest) {
  try {
    const auth = await requireAuthorization(
      "pengeluaran",
      "cycle:read"
    );

    if (!auth.authorized) {
      return auth.response;
    }

    const data = await akuntansiRepository.findBukuBesar();

    return NextResponse.json(
      {
        success: true,
        message: "Daftar buku besar berhasil diambil",
        data,
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    console.error("GET BUKU BESAR ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil daftar buku besar",
      },
      { status: 500 }
    );
  }
}
