import { NextResponse } from "next/server";
import { requireFinanceAccess } from "@/lib/auth/authorize";
import { listAkun } from "@/modules/akuntansi/akuntansi.service";

export async function GET() {
  try {
    const auth = await requireFinanceAccess();
    if (!auth.authorized) {
      return auth.response;
    }

    const data = await listAkun();
    return NextResponse.json({
      success: true,
      data,
    });
  } catch (error: unknown) {
    console.error("GET FINANCE JOURNAL ACCOUNTS ERROR:", error);
    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil daftar akun.",
      },
      { status: 500 },
    );
  }
}
