import { NextRequest, NextResponse } from "next/server";
import {
  requireAuthenticatedKaryawan,
  requireAuthorization,
} from "@/lib/auth/authorize";
import * as payrollService from "@/modules/penggajian/payroll/payroll.service";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id_karyawan = searchParams.get("id_karyawan");
    const periode = searchParams.get("periode");

    if (!id_karyawan) {
      return NextResponse.json({ error: "Parameter id_karyawan wajib diisi" }, { status: 400 });
    }

    // Slip gaji hanya untuk karyawan pemiliknya, atau petugas dengan izin salary:read
    // (HR & payroll, finance, manajer penggajian).
    const self = await requireAuthenticatedKaryawan();
    const isOwner = self.authenticated && self.id_karyawan === Number(id_karyawan);
    if (!isOwner) {
      const auth = await requireAuthorization("penggajian", "salary:read");
      if (!auth.authorized) {
        return auth.response;
      }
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