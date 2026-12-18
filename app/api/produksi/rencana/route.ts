
import { NextRequest, NextResponse } from "next/server";
import * as service from "@/modules/produksi/rencana/rencana.service";
import { requireAuthorization } from "@/lib/auth/authorize";
import { ZodError, z } from "zod";
import {
  InsufficientProductionStockError,
  RencanaAvailabilityError,
} from "@/modules/produksi/rencana/rencana.errors";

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
      error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";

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
    if (error instanceof InsufficientProductionStockError) {
      return NextResponse.json(
        {
          success: false,
          code: "INSUFFICIENT_STOCK",
          message: error.message,
          data: { shortages: error.shortages },
        },
        { status: 409 },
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

    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          code: "VALIDATION_ERROR",
          message: "Data rencana produksi tidak valid.",
          fieldErrors: z.flattenError(error).fieldErrors,
        },
        { status: 422 },
      );
    }

    const message =
      error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";

    return NextResponse.json(
      { success: false, code: "CREATE_PLAN_FAILED", message },
      { status: 500 },
    );
  }
}
