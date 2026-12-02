
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { authorizeDuty } from "@/modules/authorization/authorization.service";

export async function GET() {
  try {
    // 1. Periksa sesi Supabase Auth
    const supabase = await createClient();

    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      return NextResponse.json(
        { success: false, message: "Unauthorized" },
        { status: 401 }
      );
    }

    // 2. Periksa hak akses Budi
    // const authorization = await authorizeDuty(
    //   user.id,
    //   "pengeluaran",
    //   "invoices:write"
    // );


    const authorization = await authorizeDuty(
  user.id,
  "pengeluaran",
  "orders:write"
);
    // 3. Kembalikan hasil pemeriksaan
    return NextResponse.json({
      success: true,
      authorization,
    });

  } catch (error) {
    console.error("Authorization Error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Gagal memeriksa authorization",
        error:
          error instanceof Error
            ? error.message
            : "Unknown error",
      },
      { status: 500 }
    );
  }
}
