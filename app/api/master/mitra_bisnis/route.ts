
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import { requireSystemAdmin } from "@/lib/auth/authorize";

import {
  getAllMitraBisnis,
  createMitraBisnis,
} from "@/modules/master/mitra_bisnis/mitra_bisnis.services";

// GET semua mitra bisnis
export async function GET() {
  const auth = await requireSystemAdmin();

  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const data = await getAllMitraBisnis();

    return NextResponse.json(
      {
        success: true,
        message: "Data mitra bisnis berhasil ditemukan",
        data,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("GET MITRA BISNIS ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Gagal mengambil data mitra bisnis",
      },
      { status: 500 }
    );
  }
}

// POST tambah mitra bisnis
export async function POST(request: NextRequest) {
  const auth = await requireSystemAdmin();

  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const body = await request.json();

    const data = await createMitraBisnis(body);

    return NextResponse.json(
      {
        success: true,
        message: "Mitra bisnis berhasil ditambahkan",
        data,
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Validasi input gagal",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    console.error("POST MITRA BISNIS ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Gagal menambahkan mitra bisnis",
      },
      { status: 500 }
    );
  }
}