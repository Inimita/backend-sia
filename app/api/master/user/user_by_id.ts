
import { NextRequest, NextResponse } from "next/server";
import {
  getUserByIdService,
  updateUserService,
  deleteUserService,
} from "@/modules/master/user/user.service";
import { requireSystemAdmin } from "@/lib/auth/authorize";
import { ZodError } from "zod";

type Params = {
  params: Promise<{ id: string }>;
};

// GET user berdasarkan ID
export async function GET(
  request: NextRequest,
  { params }: Params
) {
  try {
    const auth = await requireSystemAdmin();

    if (!auth.authorized) {
      return auth.response;
    }

    const { id } = await params;
    const userId = Number(id);

    if (!Number.isInteger(userId) || userId <= 0) {
      return NextResponse.json(
        { success: false, message: "ID user tidak valid" },
        { status: 400 }
      );
    }

    const data = await getUserByIdService(userId);

    if (!data) {
      return NextResponse.json(
        { success: false, message: "User tidak ditemukan" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Berhasil mengambil detail user",
      data,
    });
  } catch (error) {
    console.error("GET User By ID Error:", error);

    return NextResponse.json(
      { success: false, message: "Gagal mengambil detail user" },
      { status: 500 }
    );
  }
}

// PATCH user
export async function PATCH(
  request: NextRequest,
  { params }: Params
) {
  try {
    const auth = await requireSystemAdmin();

    if (!auth.authorized) {
      return auth.response;
    }

    const { id } = await params;
    const userId = Number(id);

    if (!Number.isInteger(userId) || userId <= 0) {
      return NextResponse.json(
        { success: false, message: "ID user tidak valid" },
        { status: 400 }
      );
    }

    const body = await request.json();
    const data = await updateUserService(userId, body);

    if (!data) {
      return NextResponse.json(
        { success: false, message: "User tidak ditemukan" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Berhasil memperbarui user",
      data,
    });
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

    console.error("PATCH User Error:", error);

    return NextResponse.json(
      { success: false, message: "Gagal memperbarui user" },
      { status: 500 }
    );
  }
}

// DELETE user
export async function DELETE(
  request: NextRequest,
  { params }: Params
) {
  try {
    const auth = await requireSystemAdmin();

    if (!auth.authorized) {
      return auth.response;
    }

    const { id } = await params;
    const userId = Number(id);

    if (!Number.isInteger(userId) || userId <= 0) {
      return NextResponse.json(
        { success: false, message: "ID user tidak valid" },
        { status: 400 }
      );
    }

    const data = await deleteUserService(userId);

    if (!data) {
      return NextResponse.json(
        { success: false, message: "User tidak ditemukan" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Berhasil menghapus user",
      data,
    });
  } catch (error) {
    console.error("DELETE User Error:", error);

    return NextResponse.json(
      { success: false, message: "Gagal menghapus user" },
      { status: 500 }
    );
  }
}
