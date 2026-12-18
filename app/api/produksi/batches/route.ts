import { NextRequest, NextResponse } from "next/server";
import * as service from "@/modules/produksi/batches/batches.service";

export async function GET() {
  try {
    const data = await service.getAllBatches();
    return NextResponse.json({ data }, { status: 200 });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : ((error as { message?: string } | null)?.message ?? "Terjadi kesalahan");
    return NextResponse.json({ message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const data = await service.createBatch(body);
    return NextResponse.json(
      { message: "Batch produksi berhasil dibuat", data },
      { status: 201 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : ((error as { message?: string } | null)?.message ?? "Terjadi kesalahan");
    return NextResponse.json({ message }, { status: 400 });
  }
}
