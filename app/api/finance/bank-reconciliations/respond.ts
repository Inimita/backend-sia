import { NextResponse } from "next/server";
import { RekonsiliasiBankError } from "@/modules/akuntansi/akuntansi.service";

/** Ubah error layanan rekonsiliasi menjadi respons JSON yang seragam. */
export function reconciliationErrorResponse(error: unknown, context: string) {
  if (error instanceof RekonsiliasiBankError) {
    return NextResponse.json(
      { success: false, message: error.message },
      { status: error.status },
    );
  }
  console.error(`${context} ERROR:`, error);
  return NextResponse.json(
    { success: false, message: "Terjadi kesalahan pada rekonsiliasi bank." },
    { status: 500 },
  );
}

export async function readJsonBody(request: Request): Promise<unknown> {
  const body = await request.json().catch(() => undefined);
  if (!body || typeof body !== "object") {
    throw new RekonsiliasiBankError(422, "Body permintaan harus berupa JSON.");
  }
  return body;
}
