import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  requireFinanceStaff,
  requireTaxApproveAndPay,
  requireTaxReportAccess,
} from "@/lib/auth/authorize";
import * as pph21Service from "@/modules/perpajakan/pph21/pph21.service";

function isPembayaranLangsung(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const { status, nominal_pembayaran } = body as {
    status?: unknown;
    nominal_pembayaran?: unknown;
  };
  if (status === "SUDAH_DIBAYAR") return true;
  if (status === "BELUM_DIBAYAR") return false;
  return Number(nominal_pembayaran ?? 0) > 0;
}

export async function GET(req: NextRequest) {
  const auth = await requireTaxReportAccess();
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { searchParams } = new URL(req.url);
    const tahunParam = searchParams.get("tahun_periode");
    const bulanParam = searchParams.get("bulan_periode");
    const statusParam = searchParams.get("status");

    const data = await pph21Service.getAllPembayaranPPh21({
      tahun_periode: tahunParam ? Number(tahunParam) : undefined,
      bulan_periode: bulanParam ? Number(bulanParam) : undefined,
      status: statusParam || undefined,
    });

    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Gagal mengambil data pembayaran PPh 21";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// Finance Staff mengajukan tagihan setoran (BELUM_DIBAYAR).
// Pembayaran langsung (SUDAH_DIBAYAR) wajib duty perpajakan tax:approve + tax:pay.
export async function POST(req: NextRequest) {
  const staff = await requireFinanceStaff();
  if (!staff.authorized) {
    return staff.response;
  }

  try {
    const body = await req.json();
    let approverId: number | null = null;

    if (isPembayaranLangsung(body)) {
      const approver = await requireTaxApproveAndPay();
      if (!approver.authorized) {
        return approver.response;
      }
      approverId = approver.context.id_user;
    }

    const data = await pph21Service.createPembayaranPPh21(
      body,
      staff.id_user,
      approverId
    );
    return NextResponse.json({ data }, { status: 201 });
  } catch (err: unknown) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Validasi gagal", details: err.flatten() },
        { status: 400 }
      );
    }
    if (err instanceof SyntaxError) {
      return NextResponse.json({ error: "Format JSON tidak valid" }, { status: 400 });
    }
    const message =
      err instanceof Error ? err.message : "Gagal mencatat pembayaran PPh 21";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
