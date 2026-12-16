import { NextResponse } from "next/server";
import { requireAuthenticatedKaryawan } from "@/lib/auth/authorize";
import { authorizeDuty } from "@/modules/authorization/authorization.service";
import * as evaluasiService from "@/modules/penggajian/evaluasi/evaluasi.service";

export async function GET() {
  const auth = await requireAuthenticatedKaryawan();
  if (!auth.authenticated) {
    return auth.response;
  }

  try {
    const hrAuth = await authorizeDuty(
      auth.authUserId,
      "penggajian",
      "kpi:validate"
    );

    const data = await evaluasiService.getSubordinatesContextForActor(
      { id_user: auth.id_user, id_karyawan: auth.id_karyawan },
      hrAuth.allowed
    );

    return NextResponse.json({ data }, { status: 200 });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal mengambil data bawahan evaluasi",
      },
      { status: 500 }
    );
  }
}
