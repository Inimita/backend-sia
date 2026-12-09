import { getJurnalById } from "@/modules/master/perusahaan/siklus-pengeluaran/akuntansi/akuntansi.service";
import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  postJurnal,
} from "@/modules/master/perusahaan/siklus-pengeluaran/akuntansi/akuntansi.service";

import {
  requireSystemAdmin,
} from "@/lib/auth/authorize";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

// POST: Memposting jurnal berdasarkan ID
export async function POST(
  _request: Request,
  context: RouteContext
) {
  try {
    const auth = await requireSystemAdmin();

    if (!auth.authorized) {
      return auth.response;
    }

    const { id } = await context.params;

    const nilaiLama = await getJurnalById(id);
    const data = await postJurnal(id, auth.id_user);

    await writeAuditTrail({
      nama_tabel: "jurnal",
      rekaman_id: data.jurnal_id,
      aksi: "UPDATE",
      actorId: auth.id_user,
      nilai_lama: nilaiLama,
      nilai_baru: data,
      alasan: "Posting jurnal akuntansi",
    });

    return NextResponse.json(
      {
        success: true,
        message: "Jurnal berhasil diposting",
        data,
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "ID jurnal tidak valid",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    if (error instanceof Error) {
      if (error.message === "Jurnal tidak ditemukan") {
        return NextResponse.json(
          {
            success: false,
            message: "Jurnal tidak ditemukan",
          },
          { status: 404 }
        );
      }

      console.error("POST JURNAL ERROR:", error);
    }

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat memposting jurnal",
      },
      { status: 500 }
    );
  }
}