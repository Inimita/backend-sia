import { NextRequest, NextResponse } from "next/server";
import * as payrollService from "@/modules/penggajian/payroll/payroll.service";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id_karyawan = searchParams.get("id_karyawan");
    const periode = searchParams.get("periode");

    if (!id_karyawan) {
      return NextResponse.json({ error: "Parameter id_karyawan wajib diisi" }, { status: 400 });
    }

    const data = await payrollService.getSlipGajiKaryawan(
      Number(id_karyawan),
      periode ? Number(periode) : undefined
    );

    return NextResponse.json({ data }, { status: 200 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Gagal mengambil slip gaji" },
      { status: 400 }
    );
  }
}