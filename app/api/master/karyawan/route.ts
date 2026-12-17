import { requireAuthorization } from "@/lib/auth/authorize";
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

// GET semua karyawan
export async function GET() {
  const auth = await requireAuthorization(
    "penggajian",
    "cycle:read"
  );

  if (!auth.authorized) {
    return auth.response;
  }

  const { data, error } = await supabaseAdmin
    .from("karyawan")
    .select("*, departemen(id_departemen, nama_departemen)")
    .order("id_karyawan", { ascending: true });

  if (error) {
    console.error("GET KARYAWAN ERROR:", error);

    return NextResponse.json(
      { message: error.message },
      { status: 500 }
    );
  }

  return NextResponse.json(
    { data },
    { status: 200 }
  );
}

// POST tambah karyawan
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuthorization(
    "penggajian",
    "employees:write"
  );

  if (!auth.authorized) {
    return auth.response;
  }

    const body = await request.json();

    const {
      id_user,
      nama_karyawan,
      npwp,
      jabatan,
      tanggal_masuk,
      status_ptkp,
      gaji_pokok,
      tunjangan_jabatan,
      tarif_transport_harian,
      no_rekening,
      no_bpjs,
      id_departemen,
    } = body;

    // Validasi sederhana
    if (!nama_karyawan || !nama_karyawan.trim()) {
      return NextResponse.json(
        { message: "Nama karyawan wajib diisi" },
        { status: 400 }
      );
    }
    
    const { data, error } = await supabaseAdmin
      .from("karyawan")
      .insert({
        id_user: id_user ?? null,
        nama_karyawan,
        npwp,
        jabatan,
        tanggal_masuk,
        status_ptkp,
        gaji_pokok,
        tunjangan_jabatan,
        tarif_transport_harian,
        no_rekening,
        no_bpjs,
        id_departemen: id_departemen ?? null,
      })
      .select()
      .single();

    if (error) {
      console.error("POST KARYAWAN ERROR:", error);

      return NextResponse.json(
        { message: error.message },
        { status: 400 }
      );
    }

    return NextResponse.json(
      {
        message: "Karyawan berhasil ditambahkan",
        data,
      },
      { status: 201 }
    );
  } catch (error) {
  console.error("POST KARYAWAN ERROR:", error);

  return NextResponse.json(
    {
      message: "Terjadi kesalahan saat memproses request",
      error:
        error instanceof Error
          ? error.message
          : "Unknown error",
    },
    { status: 400 }
  );
}
}
