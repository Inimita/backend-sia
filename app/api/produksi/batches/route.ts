import { NextRequest, NextResponse } from "next/server";
import {
  requireAuthorization,
  requireFinanceCycleRead,
} from "@/lib/auth/authorize";
import * as service from "@/modules/produksi/batches/batches.service";

export async function GET() {
  const auth = await requireFinanceCycleRead(
    "produksi",
    "cycle:read",
  );
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const data = await service.getAllBatches();
    return NextResponse.json({ data }, { status: 200 });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Terjadi kesalahan";
    return NextResponse.json({ message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuthorization("produksi", "batches:write");
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const body = await request.json();
    const data = await service.createBatch(body);
    return NextResponse.json(
      { message: "Batch produksi berhasil dibuat", data },
      { status: 201 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Terjadi kesalahan";
    return NextResponse.json({ message }, { status: 400 });
  }
}
