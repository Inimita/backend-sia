
import { NextRequest, NextResponse } from "next/server";
import * as service from "@/modules/produksi/rencana/rencana.service";
import { requireAuthorization } from "@/lib/auth/authorize";
import { ZodError } from "zod";

export async function GET() {
  try {
    const auth = await requireAuthorization("produksi", "cycle:read");
    if (!auth.authorized) return auth.response;

    const [rencana, boms] = await Promise.all([
      service.getAllRencana(),
      service.getActiveBoms(),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        items: rencana,
        boms,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Terjadi kesalahan";

    return NextResponse.json(
      { success: false, message },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuthorization("produksi", "ppic:manage");
    if (!auth.authorized) return auth.response;

    const body = await request.json();
    const data = await service.createRencana(body);

    return NextResponse.json(
      {
        success: true,
        message: "Rencana produksi berhasil dibuat",
        data,
      },
      { status: 201 },
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Terjadi kesalahan";

    return NextResponse.json(
      { success: false, message },
      { status: error instanceof ZodError ? 400 : 400 },
    );
  }
}
