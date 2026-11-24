
import { NextRequest, NextResponse } from "next/server";
import {
  getAllUserService,
  createUserService,
} from "@/modules/master/user/user.service";
import { requireSystemAdmin } from "@/lib/auth/authorize";
import { ZodError } from "zod";

// GET semua user
export async function GET() {
  try {
    const auth = await requireSystemAdmin();

    if (!auth.authorized) {
      return auth.response;
    }

    const data = await getAllUserService();

    return NextResponse.json({
      success: true,
      message: "Berhasil mengambil data user",
      data,
    });
  } catch (error) {
    console.error("GET User Error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Gagal mengambil data user",
      },
      { status: 500 }
    );
  }
}

// POST user baru
export async function POST(request: NextRequest) {
  try {
    const auth = await requireSystemAdmin();

    if (!auth.authorized) {
      return auth.response;
    }

    const body = await request.json();

    const data = await createUserService(body);

    return NextResponse.json(
      {
        success: true,
        message: "Berhasil menambahkan user",
        data,
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Validasi data gagal",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    console.error("POST User Error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Gagal menambahkan user",
      },
      { status: 500 }
    );
  }
}
