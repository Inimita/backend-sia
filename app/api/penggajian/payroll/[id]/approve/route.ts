import { NextRequest, NextResponse } from "next/server";
import { requireAuthorization } from "@/lib/auth/authorize";
import * as payrollService from "@/modules/penggajian/payroll/payroll.service";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthorization("penggajian", "payroll:approve");
  if (!auth.authorized) {
    return auth.response;
  }
  // Persetujuan sekaligus memposting jurnal akrual, jadi manajer juga wajib punya journals:post.
  const postAuth = await requireAuthorization("penggajian", "journals:post");
  if (!postAuth.authorized) {
    return postAuth.response;
  }

  try {
    const { id } = await context.params;
    const payrollId = Number(id);
    if (Number.isNaN(payrollId)) {
      return NextResponse.json({ error: "ID penggajian tidak valid" }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const data = await payrollService.approveFinance(
      payrollId,
      auth.context.id_user,
      body
    );
    return NextResponse.json({ data }, { status: 200 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Gagal menyetujui penggajian" },
      { status: 400 }
    );
  }
}