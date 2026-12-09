import { getFakturPemasokById } from "@/modules/master/perusahaan/siklus-pengeluaran/faktur-pemasok/faktur-pemasok.service";
import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import { requireAuthorization } from "@/lib/auth/authorize";
import {
  listTransaksiUtang,
  createTransaksiUtang,
} from "@/modules/master/perusahaan/siklus-pengeluaran/transaksi-utang/transaksi-utang.service";

export async function GET(request: NextRequest) {
  const auth = await requireAuthorization(
    "pengeluaran",
    "cycle:read",
  );

  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const query = Object.fromEntries(
      request.nextUrl.searchParams.entries(),
    );

    const result = await listTransaksiUtang(query);

    return NextResponse.json(
      {
        success: true,
        message: "Daftar transaksi utang berhasil diambil",
        data: result,
      },
      { status: 200 },
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Parameter pencarian tidak valid",
          errors: error.issues,
        },
        { status: 400 },
      );
    }

    return NextResponse.json(
      {
        success: false,
        message: "Gagal mengambil daftar transaksi utang",
      },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuthorization(
    "pengeluaran",
    "invoices:write",
  );

  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const body: unknown = await request.json();

    const fakturId =
      typeof body === "object" &&
      body !== null &&
      "faktur_id" in body &&
      typeof body.faktur_id === "number"
        ? body.faktur_id
        : null;

    const nilaiLamaFaktur =
      fakturId !== null
        ? await getFakturPemasokById(fakturId)
        : null;

    const result = await createTransaksiUtang(
      body,
      auth.context.id_user,
    );

    await writeAuditTrail({
      nama_tabel: "transaksi_utang",
      rekaman_id: result.utang_id,
      aksi: "CREATE",
      actorId: auth.context.id_user,
      nilai_lama: null,
      nilai_baru: result,
      alasan: "Pencatatan transaksi utang pemasok",
    });

    if (nilaiLamaFaktur) {
      try {
        const nilaiBaruFaktur = await getFakturPemasokById(
          nilaiLamaFaktur.faktur_id,
        );

        await writeAuditTrail({
          nama_tabel: "faktur_pemasok",
          rekaman_id: nilaiBaruFaktur.faktur_id,
          aksi: "UPDATE",
          actorId: auth.context.id_user,
          nilai_lama: nilaiLamaFaktur,
          nilai_baru: nilaiBaruFaktur,
          alasan: "Status faktur diperbarui setelah pencatatan transaksi utang",
        });
      } catch (auditSnapshotError) {
        console.error(
          "[AUDIT_TRAIL_RELATED_RECORD_FAILED]",
          auditSnapshotError,
        );
      }
    }

    return NextResponse.json(
      {
        success: true,
        message: "Transaksi utang berhasil dicatat",
        data: result,
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Data transaksi utang tidak valid",
          errors: error.issues,
        },
        { status: 400 },
      );
    }

    if (error instanceof SyntaxError) {
      return NextResponse.json(
        {
          success: false,
          message: "Format JSON tidak valid",
        },
        { status: 400 },
      );
    }

    if (error instanceof Error) {
      const notFoundMessages = [
        "Faktur pemasok tidak ditemukan",
        "Pesanan pembelian tidak ditemukan",
        "Penerimaan barang tidak ditemukan",
      ];

      const conflictMessages = [
        "Faktur tersebut sudah memiliki transaksi utang",
        "Status faktur berubah saat transaksi utang dibuat",
      ];

      if (notFoundMessages.includes(error.message)) {
        return NextResponse.json(
          {
            success: false,
            message: error.message,
          },
          { status: 404 },
        );
      }

      if (conflictMessages.includes(error.message)) {
        return NextResponse.json(
          {
            success: false,
            message: error.message,
          },
          { status: 409 },
        );
      }

      const businessValidationMessages = [
        "Identitas pengguna tidak valid",
        "Faktur harus berstatus Menunggu Pencocokan dan tidak sedang ditahan",
        "Pemasok pada faktur tidak sama dengan pemasok pada PO",
        "PO belum disetujui",
        "Penerimaan barang tidak berasal dari PO yang dipilih",
        "Penerimaan barang belum menyelesaikan QC atau tidak memiliki barang yang lolos",
        "Total faktur harus lebih besar dari nol",
        "Total faktur melebihi batas NUMERIC(18,2)",
        "Tanggal jatuh tempo faktur belum tersedia",
        "Format nilai uang tidak valid",
      ];

      if (businessValidationMessages.includes(error.message)) {
        return NextResponse.json(
          {
            success: false,
            message: error.message,
          },
          { status: 400 },
        );
      }
    }

    return NextResponse.json(
      {
        success: false,
        message: "Gagal mencatat transaksi utang",
      },
      { status: 500 },
    );
  }
}