import { writeAuditTrail } from "@/modules/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { getAllPemasok, createPemasok } from "@/modules/siklus-pengeluaran/pemasok/pemasok.service";
import { requireAuthorization, requireSystemAdmin } from "@/lib/auth/authorize";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuthorization("pengeluaran", "cycle:read");
    if (!auth.authorized) return auth.response;
    const query = Object.fromEntries(request.nextUrl.searchParams.entries());
    const data = await getAllPemasok(query);
    return NextResponse.json({ success: true, message: "Daftar pemasok berhasil diambil", data });
  } catch (error: unknown) {
    if (error instanceof ZodError) return NextResponse.json({ success: false, message: "Parameter pencarian tidak valid", errors: error.issues }, { status: 400 });
    console.error("GET pemasok error:", error);
    return NextResponse.json({ success: false, message: "Terjadi kesalahan saat mengambil daftar pemasok" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireSystemAdmin();
    if (!auth.authorized) return auth.response;
    const body = await request.json();
    const data = await createPemasok(body);
    await writeAuditTrail({ nama_tabel: "pemasok", rekaman_id: data.pemasok_id, aksi: "CREATE", actorId: auth.id_user, nilai_lama: null, nilai_baru: data, alasan: "Penambahan data pemasok" });
    return NextResponse.json({ success: true, message: "Pemasok berhasil ditambahkan", data }, { status: 201 });
  } catch (error: unknown) {
    if (error instanceof ZodError) return NextResponse.json({ success: false, message: "Data pemasok tidak valid", errors: error.issues }, { status: 400 });
    if (error instanceof SyntaxError) return NextResponse.json({ success: false, message: "Format JSON tidak valid" }, { status: 400 });
    console.error("POST pemasok error:", error);
    return NextResponse.json({ success: false, message: "Terjadi kesalahan saat menambahkan pemasok" }, { status: 500 });
  }
}
