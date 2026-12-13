import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireAuthenticatedUser } from "@/lib/auth/authorize";
import * as ppnService from "@/modules/perpajakan/ppn/ppn.service";

export async function GET(req: NextRequest) {
  const auth = await requireAuthenticatedUser();
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { searchParams } = new URL(req.url);
    const tahunParam = searchParams.get("tahun_periode");
    const bulanParam = searchParams.get("bulan_periode");

    const data = await ppnService.getLaporanPPNKeluaran({
      tahun_periode: tahunParam ? Number(tahunParam) : undefined,
      bulan_periode: bulanParam ? Number(bulanParam) : undefined,
    });

    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Parameter laporan PPN Keluaran tidak valid", details: err.flatten() },
        { status: 400 }
      );
    }
    const message =
      err instanceof Error ? err.message : "Gagal mengambil laporan PPN Keluaran";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
