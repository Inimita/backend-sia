import { getJurnalById } from "@/modules/siklus-pengeluaran/akuntansi/akuntansi.service";
import { writeAuditTrail } from "@/modules/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  postJurnal,
} from "@/modules/siklus-pengeluaran/akuntansi/akuntansi.service";

import {
  requireCycleFinanceStaff,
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
    // Finance Staff yang ditugaskan di siklus Pengeluaran memposting jurnalnya sendiri.
    const auth = await requireCycleFinanceStaff("pengeluaran");

    if (!auth.authorized) {
      return auth.response;
    }

    const { id } = await context.params;

    const nilaiLama = await getJurnalById(id);
    const data = await postJurnal(id, auth.context.id_user);

    await writeAuditTrail({
      nama_tabel: "jurnal",
      rekaman_id: data.jurnal_id,
      aksi: "UPDATE",
      actorId: auth.context.id_user,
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
      const businessErrors: Record<string, number> = {
        "Jurnal tidak ditemukan": 404,
        "Hanya jurnal Draft yang dapat diposting": 400,
        "Jurnal harus memiliki minimal dua detail": 400,
        "Jurnal transaksi utang harus memiliki buku pembantu sebelum diposting": 400,
        "Terdapat akun jurnal yang sudah tidak tersedia": 400,
        "Jurnal tidak seimbang dan tidak dapat diposting": 400,
        "Jurnal tidak berhasil diposting karena statusnya telah berubah": 409,
      };

      const status = businessErrors[error.message];

      if (status) {
        return NextResponse.json(
          {
            success: false,
            message: error.message,
          },
          { status }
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
