
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function GET() {
  try {
    // 1. Ambil session Supabase
    const supabase = await createClient();

    const {
      data: { user: authUser },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !authUser) {
      return NextResponse.json(
        {
          success: false,
          message: "Unauthorized. Silakan login terlebih dahulu.",
        },
        { status: 401 }
      );
    }

    // 2. Cari akun aplikasi berdasarkan UUID Auth
    const { data: user, error: userError } = await supabaseAdmin
      .from("users")
      .select(`
        id_user,
        username,
        email,
        nama_lengkap,
        is_active,
        id_role,
        id_karyawan
      `)
      .eq("auth_user_id", authUser.id)
      .maybeSingle();

    if (userError) throw userError;

    // 3. Pastikan akun aplikasi tersedia dan aktif
    if (!user || !user.is_active) {
      await supabase.auth.signOut();

      return NextResponse.json(
        {
          success: false,
          message: "Akun tidak ditemukan atau tidak aktif",
        },
        { status: 403 }
      );
    }

    // 4. Kembalikan data pengguna
    return NextResponse.json({
      success: true,
      message: "Data pengguna berhasil diambil",
      data: user,
    });

  } catch (error) {
    console.error("Get Current User Error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan pada server",
      },
      { status: 500 }
    );
  }
}