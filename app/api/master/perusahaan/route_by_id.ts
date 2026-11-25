import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requireSystemAdmin } from "@/lib/auth/authorize";

type Context = {
  params: Promise<{ id: string }>;
};

// GET berdasarkan ID
export async function GET(
  request: NextRequest,
  { params }: Context
) {
    const auth = await requireSystemAdmin();

  if (!auth.authorized) {
    return auth.response;
  }
  const { id } = await params;

  const { data, error } = await supabaseAdmin
    .from("perusahaan")
    .select("*")
    .eq("id_perusahaan", id)
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { message: error.message },
      { status: 500 }
    );
  }

  if (!data) {
    return NextResponse.json(
      { message: "Perusahaan tidak ditemukan" },
      { status: 404 }
    );
  }

  return NextResponse.json({ data });
}

// PATCH berdasarkan ID
export async function PATCH(
  request: NextRequest,
  { params }: Context
) {
    const auth = await requireSystemAdmin();

  if (!auth.authorized) {
    return auth.response;
  }
  const { id } = await params;
  const body = await request.json();

  const { data, error } = await supabaseAdmin
    .from("perusahaan")
    .update(body)
    .eq("id_perusahaan", id)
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
      { message: "Perusahaan tidak ditemukan" },
      { status: 404 }
    );
  }

  return NextResponse.json({
    message: "Perusahaan berhasil diperbarui",
    data,
  });
}

// DELETE berdasarkan ID
export async function DELETE(
  request: NextRequest,
  { params }: Context
) {
    const auth = await requireSystemAdmin();

  if (!auth.authorized) {
    return auth.response;
  }
  const { id } = await params;

  const { data, error } = await supabaseAdmin
    .from("perusahaan")
    .delete()
    .eq("id_perusahaan", id)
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
      { message: "Perusahaan tidak ditemukan" },
      { status: 404 }
    );
  }

  return NextResponse.json({
    message: "Perusahaan berhasil dihapus",
  });
}