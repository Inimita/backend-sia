import { getTransaksiUtangById } from "@/modules/siklus-pengeluaran/transaksi-utang/transaksi-utang.service";
import { writeAuditTrail } from "@/modules/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import { requireAuthorization } from "@/lib/auth/authorize";
import {
  listPembayaran,
  createPembayaran,
} from "@/modules/siklus-pengeluaran/pembayaran/pembayaran.service";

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

    const result = await listPembayaran(query);

    return NextResponse.json(
      {
        success: true,
        message: "Daftar pembayaran berhasil diambil",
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
        message: "Gagal mengambil daftar pembayaran",
      },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuthorization(
    "pengeluaran",
    "payments:write",
  );

  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const body: unknown = await request.json();

    const allocationIds =
      typeof body === "object" &&
      body !== null &&
      "allocations" in body &&
      Array.isArray(body.allocations)
        ? body.allocations
            .map((allocation) => {
              if (
                typeof allocation === "object" &&
                allocation !== null &&
                "utang_id" in allocation &&
                typeof allocation.utang_id === "number"
              ) {
                return allocation.utang_id;
              }

              return null;
            })
            .filter((id): id is number => id !== null)
        : [];

    const nilaiLamaUtang = await Promise.all(
      [...new Set(allocationIds)].map((utangId) =>
        getTransaksiUtangById(utangId),
      ),
    );

    const result = await createPembayaran(
      body,
      auth.context.id_user,
    );

    await writeAuditTrail({
      nama_tabel: "pembayaran",
      rekaman_id: result.pembayaran_id,
      aksi: "CREATE",
      actorId: auth.context.id_user,
      nilai_lama: null,
      nilai_baru: result,
      alasan: "Pencatatan pembayaran utang pemasok",
    });

    for (const nilaiLama of nilaiLamaUtang) {
      const nilaiBaru = await getTransaksiUtangById(
        nilaiLama.utang_id,
      );

      await writeAuditTrail({
        nama_tabel: "transaksi_utang",
        rekaman_id: nilaiBaru.utang_id,
        aksi: "UPDATE",
        actorId: auth.context.id_user,
        nilai_lama: nilaiLama,
        nilai_baru: nilaiBaru,
        alasan: `Perubahan saldo utang akibat pembayaran ${result.no_pembayaran}`,
      });
    }

    return NextResponse.json(
      {
        success: true,
        message: "Pembayaran berhasil dicatat",
        data: result,
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Data pembayaran tidak valid",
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
      const message = error.message;

      if (
        message === "Satu atau lebih transaksi utang tidak ditemukan" ||
        message === "Transaksi utang tidak ditemukan" ||
        /^Transaksi utang \d+ tidak ditemukan$/.test(message)
      ) {
        return NextResponse.json(
          { success: false, message },
          { status: 404 },
        );
      }

      if (
        message.includes("berubah saat pembayaran diproses")
      ) {
        return NextResponse.json(
          { success: false, message },
          { status: 409 },
        );
      }

      if (
        message === "Identitas pengguna tidak valid" ||
        message === "Format nilai uang tidak valid" ||
        message === "Minimal satu utang harus dialokasikan" ||
        message === "Satu transaksi utang hanya boleh muncul sekali dalam satu pembayaran" ||
        message.includes("melebihi sisa tagihan") ||
        message.includes("tidak memiliki sisa tagihan") ||
        message.includes("tidak dapat menerima pembayaran") ||
        message.includes("harus lebih besar dari nol") ||
        message.includes("melebihi batas NUMERIC(18,2)")
      ) {
        return NextResponse.json(
          { success: false, message },
          { status: 400 },
        );
      }
    }

    return NextResponse.json(
      {
        success: false,
        message: "Gagal mencatat pembayaran",
      },
      { status: 500 },
    );
  }
}