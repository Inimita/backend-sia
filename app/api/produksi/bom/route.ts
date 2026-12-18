import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as service from "@/modules/produksi/bom/bom.service";

// GET /api/produksi/bom: daftar BOM beserta rincian bahan.
export async function GET() {
  const auth = await requireAuthorization("produksi", "cycle:read");
  if (!auth.authorized) return auth.response;

  try {
    const data = await service.getAllBoms();
    return NextResponse.json({ success: true, data });
  } catch (error) {
    const message = error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";
    return NextResponse.json({ success: false, message }, { status: 500 });
  }
}

// POST /api/produksi/bom: PPIC membuat BOM (Bill of Material) baru.
export async function POST(request: NextRequest) {
  const auth = await requireAuthorization("produksi", "ppic:manage");
  if (!auth.authorized) return auth.response;

  try {
    const body = await request.json();
    const data = await service.createBom(body);
    return NextResponse.json(
      { success: true, message: "BOM berhasil dibuat", data },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: error.issues[0]?.message ?? "Data BOM tidak valid",
          errors: error.issues,
        },
        { status: 400 },
      );
    }
    if (error instanceof service.BomValidationError) {
      return NextResponse.json({ success: false, message: error.message }, { status: 400 });
    }
    console.error("Create BOM Error:", error);
    return NextResponse.json(
      { success: false, message: "Terjadi kesalahan pada server" },
      { status: 500 },
    );
  }
}
