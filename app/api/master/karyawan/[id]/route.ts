
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requireAuthorization } from "@/lib/auth/authorize";


type Context = {
  params: Promise<{ id: string }>;
};

// GET karyawan berdasarkan ID
export async function GET(
  request: NextRequest,
  { params }: Context
) {
  const auth = await requireAuthorization(
    "penggajian",
    "cycle:read"
  );

  if (!auth.authorized) {
    return auth.response;
  }

  const { id } = await params;

  // Lanjutkan kode GET kamu seperti sebelumnya

  if (!/^[1-9]\d*$/.test(id)) {
    return NextResponse.json(
      { message: "ID karyawan tidak valid" },
      { status: 400 }
    );
  }

  const { data, error } = await supabaseAdmin
    .from("karyawan")
    .select("*")
    .eq("id_karyawan", Number(id))
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { message: error.message },
      { status: 500 }
    );
  }

  if (!data) {
    return NextResponse.json(
      { message: "Karyawan tidak ditemukan" },
      { status: 404 }
    );
  }

  return NextResponse.json({ data });
}

// PATCH update karyawan
export async function PATCH(
  request: NextRequest,
  { params }: Context
) {
  const auth = await requireAuthorization(
    "penggajian",
    "employees:write"
  );

  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { id } = await params;

    // Lanjutkan kode PATCH kamu seperti sebelumnya

    const body = await request.json();

    const allowedFields = [
      "id_user",
      "nama_karyawan",
      "npwp",
      "jabatan",
      "tanggal_masuk",
      "status_ptkp",
      "gaji_pokok",
      "tunjangan_jabatan",
      "tarif_transport_harian",
      "no_rekening",
      "no_bpjs",
      "id_departemen",
    ];

    const updateData = Object.fromEntries(
      Object.entries(body).filter(([key]) =>
        allowedFields.includes(key)
      )
    );

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json(
        { message: "Tidak ada data yang diperbarui" },
        { status: 400 }
      );
    }

    const { data, error } = await supabaseAdmin
      .from("karyawan")
      .update(updateData)
      .eq("id_karyawan", Number(id))
      .select()
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { message: error.message },
        { status: 400 }
      );
    }

    if (!data) {
      return NextResponse.json(
        { message: "Karyawan tidak ditemukan" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      message: "Karyawan berhasil diperbarui",
      data,
    });
  } catch {
    return NextResponse.json(
      { message: "Format request JSON tidak valid" },
      { status: 400 }
    );
  }
}

// DELETE karyawan
export async function DELETE(
  request: NextRequest,
  { params }: Context
) {
  const auth = await requireAuthorization(
    "penggajian",
    "employees:write"
  );

  if (!auth.authorized) {
    return auth.response;
  }

  const { id } = await params;

  // Lanjutkan kode DELETE kamu seperti sebelumnya

  if (!/^[1-9]\d*$/.test(id)) {
    return NextResponse.json(
      { message: "ID karyawan tidak valid" },
      { status: 400 }
    );
  }

  const { data, error } = await supabaseAdmin
    .from("karyawan")
    .delete()
    .eq("id_karyawan", Number(id))
    .select()
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { message: error.message },
      { status: 400 }
    );
  }

  if (!data) {
    return NextResponse.json(
      { message: "Karyawan tidak ditemukan" },
      { status: 404 }
    );
  }

  return NextResponse.json({
    message: "Karyawan berhasil dihapus",
  });
}
