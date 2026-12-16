import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireTaxApproveAndPay } from "@/lib/auth/authorize";
import * as pph21Service from "@/modules/perpajakan/pph21/pph21.service";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  // ACC & bayar tagihan setoran: hanya pemegang duty perpajakan tax:approve + tax:pay
  const auth = await requireTaxApproveAndPay();
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { id } = await context.params;
    const pembayaranId = Number(id);
    if (!Number.isInteger(pembayaranId) || pembayaranId <= 0) {
      return NextResponse.json(
        { error: "ID pembayaran pajak tidak valid" },
        { status: 400 }
      );
    }

    const body = await req.json();
    const data = await pph21Service.lunasiPembayaranPPh21(
      pembayaranId,
      body,
      auth.context.id_user
    );
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Validasi gagal", details: err.flatten() },
        { status: 400 }
      );
    }
    const message =
      err instanceof Error ? err.message : "Gagal memperbarui pembayaran PPh 21";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
