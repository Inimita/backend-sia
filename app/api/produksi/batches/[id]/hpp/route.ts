import { NextRequest, NextResponse } from "next/server";
import { requireAuthorization } from "@/lib/auth/authorize";
import { writeAuditTrail } from "@/modules/siklus-pengeluaran/audit-trail/audit-trail.writer";
import * as service from "@/modules/produksi/batches/batches.service";

type Params = { params: Promise<{ id: string }> };

// PATCH /api/produksi/batches/[id]/hpp
// Body: { controller_note: string }
export async function PATCH(request: NextRequest, { params }: Params) {
  const auth = await requireAuthorization("produksi", "production_costs:review");
  if (!auth.authorized) return auth.response;

  try {
    const { id } = await params;
    const body = await request.json();
    const data = await service.reviewHpp(
      Number(id),
      body,
      auth.context.id_user,
    );
    for (const journal of data.jurnal_otomatis) {
      await writeAuditTrail({
        nama_tabel: "jurnal",
        rekaman_id: journal.jurnal_id,
        aksi: "CREATE",
        actorId: auth.context.id_user,
        nilai_baru: journal,
      });
    }
    return NextResponse.json(
      { message: "HPP berhasil ditinjau dan diverifikasi", data },
      { status: 200 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";
    const status = message === "Batch tidak ditemukan" ? 404 : 400;
    return NextResponse.json({ message }, { status });
  }
}
