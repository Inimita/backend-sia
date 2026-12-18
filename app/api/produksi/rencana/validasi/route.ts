import { NextRequest, NextResponse } from "next/server";
import { ZodError, z } from "zod";
import { requireAuthorization } from "@/lib/auth/authorize";
import { RencanaAvailabilityError } from "@/modules/produksi/rencana/rencana.errors";
import { validateRencanaStock } from "@/modules/produksi/rencana/rencana.service";

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuthorization("produksi", "ppic:manage");
    if (!auth.authorized) return auth.response;

    const result = await validateRencanaStock(await request.json());
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          code: "VALIDATION_ERROR",
          message: "Data pemeriksaan stok tidak valid.",
          fieldErrors: z.flattenError(error).fieldErrors,
        },
        { status: 422 },
      );
    }

    if (error instanceof RencanaAvailabilityError) {
      return NextResponse.json(
        {
          success: false,
          code: "BOM_UNAVAILABLE",
          message: error.message,
        },
        { status: 422 },
      );
    }

    const message =
      error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";
    return NextResponse.json(
      {
        success: false,
        code: "STOCK_CHECK_FAILED",
        message,
      },
      { status: 500 },
    );
  }
}
