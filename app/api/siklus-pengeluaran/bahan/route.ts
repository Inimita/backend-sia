import { NextResponse } from "next/server";

import { requireAuthorization } from "@/lib/auth/authorize";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** Master bahan untuk pilihan pada formulir FPBB. */
export async function GET() {
  try {
    const auth = await requireAuthorization("pengeluaran", "cycle:read");
    if (!auth.authorized) return auth.response;

    const { data, error } = await supabaseAdmin
      .from("bahan")
      .select(
        "bahan_id,kode_bahan,nama_bahan,jenis_bahan,satuan,stok_minimum,stok_saat_ini,status",
      )
      .order("nama_bahan", { ascending: true })
      .limit(500);

    if (error) throw error;

    return NextResponse.json({
      success: true,
      message: "Daftar bahan berhasil diambil",
      data: { items: data ?? [], total: data?.length ?? 0, nextCursor: null },
    });
  } catch (error) {
    console.error("GET master bahan pengeluaran error:", error);
    return NextResponse.json(
      { success: false, message: "Gagal mengambil daftar bahan" },
      { status: 500 },
    );
  }
}