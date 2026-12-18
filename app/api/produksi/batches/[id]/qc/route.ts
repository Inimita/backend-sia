
import { NextRequest, NextResponse } from "next/server";
import { requireAuthorization } from "@/lib/auth/authorize";
import { writeAuditTrail } from "@/modules/siklus-pengeluaran/audit-trail/audit-trail.writer";
import * as service from "@/modules/produksi/batches/batches.service";

type Params = { params: Promise<{ id: string }> };

// PATCH /api/produksi/batches/[id]/qc
// Body:
// { action: "review", qc_note: "..." }
// { action: "rilis" }
// { action: "tahan", hold_reason: "..." }

export async function PATCH(request: NextRequest, { params }: Params) {
  const auth = await requireAuthorization("produksi", "production_qc:write");
  if (!auth.authorized) return auth.response;

  try {
    const { id } = await params;
    const body = await request.json();

    const data = await service.processQc(
      Number(id),
      body,
      auth.context.id_user,
    );
    if (data?.jurnal_otomatis) {
      await writeAuditTrail({
        nama_tabel: "jurnal",
        rekaman_id: data.jurnal_otomatis.jurnal_id,
        aksi: "CREATE",
        actorId: auth.context.id_user,
        nilai_baru: data.jurnal_otomatis,
      });
    }

    let message = "Proses QC berhasil";

    if (body.action === "review") {
      message = "Hasil tinjauan QC berhasil disimpan";
    } else if (body.action === "rilis") {
      message = "Batch berhasil dirilis QC";
    } else if (body.action === "tahan") {
      message = "Batch berhasil ditahan (Hold)";
    }

    return NextResponse.json(
      { message, data },
      { status: 200 },
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : (error as { message?: string } | null)?.message || "Terjadi kesalahan";

    const status =
      message === "Batch tidak ditemukan" ? 404 : 400;

    return NextResponse.json(
      { message },
      { status },
    );
  }
}
