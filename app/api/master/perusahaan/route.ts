import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requireSystemAdmin } from "@/lib/auth/authorize";

// GET semua perusahaan
export async function GET() {
  const auth = await requireSystemAdmin();

  if (!auth.authorized) {
    return auth.response;
  }
  const { data, error } = await supabaseAdmin
    .from("perusahaan")
    .select("*")
    .order("id_perusahaan", { ascending: true });

  if (error) {
    return NextResponse.json(
      { message: error.message },
      { status: 500 }
    );
  }

  return NextResponse.json({ data }, { status: 200 });
}

// POST perusahaan baru
export async function POST(request: NextRequest) {
  const auth = await requireSystemAdmin();

  if (!auth.authorized) {
    return auth.response;
  }
  const body = await request.json();

  const { data, error } = await supabaseAdmin
    .from("perusahaan")
    .insert(body)
    .select()
    .single();

  if (error) {
    return NextResponse.json(
      { message: error.message },
      { status: 400 }
    );
  }

  return NextResponse.json(
    { message: "Perusahaan berhasil ditambahkan", data },
    { status: 201 }
  );
}