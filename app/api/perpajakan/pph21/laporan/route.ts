import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as pph21Service from "@/modules/perpajakan/pph21/pph21.service";

export async function GET(req: NextRequest) {
  const auth = await requireAuthorization("penggajian", "cycle:read");
  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { searchParams } = new URL(req.url);
    const tahunParam = searchParams.get("tahun_periode");
    const bulanParam = searchParams.get("bulan_periode");

    const data = await pph21Service.getLaporanPPh21({
      tahun_periode: tahunParam ? Number(tahunParam) : undefined,
      bulan_periode: bulanParam ? Number(bulanParam) : undefined,
    });

    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: "Parameter laporan tidak valid", details: err.flatten() },
        { status: 400 }
      );
    }
    const message =
      err instanceof Error ? err.message : "Gagal mengambil laporan PPh 21";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
