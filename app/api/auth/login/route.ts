
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { loginService } from "@/modules/auth/auth.service";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    const result = await loginService(body);

    return NextResponse.json({
      success: true,
      message: "Login berhasil",
      data: result.user,
    });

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

    if (error instanceof Error) {
      if (error.message === "INVALID_CREDENTIALS") {
        return NextResponse.json(
          {
            success: false,
            message: "Username/email atau password salah",
          },
          { status: 401 }
        );
      }

      if (error.message === "ACCOUNT_INACTIVE") {
        return NextResponse.json(
          {
            success: false,
            message: "Akun tidak aktif",
          },
          { status: 403 }
        );
      }

      if (error.message === "AUTH_ACCOUNT_NOT_LINKED") {
        return NextResponse.json(
          {
            success: false,
            message: "Akun belum terhubung dengan Supabase Auth",
          },
          { status: 403 }
        );
      }

      if (error.message === "AUTH_ACCOUNT_MISMATCH") {
        return NextResponse.json(
          {
            success: false,
            message: "Identitas autentikasi tidak sesuai",
          },
          { status: 403 }
        );
      }
    }

    console.error("Login Error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan pada server",
      },
      { status: 500 }
    );
  }
}