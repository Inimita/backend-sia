import { writeAuditTrail } from "@/modules/master/perusahaan/siklus-pengeluaran/audit-trail/audit-trail.writer";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  getPemasokById,
  updatePemasok,
  deletePemasok,
} from "@/modules/master/perusahaan/siklus-pengeluaran/pemasok/pemasok.service";

import {
  requireAuthorization,
  requireSystemAdmin,
} from "@/lib/auth/authorize";

type RouteContext = {
  params: Promise<{ id: string }>;
};

// GET: Mengambil detail pemasok
export async function GET(
  _request: NextRequest,
  { params }: RouteContext
) {
  try {
    const auth = await requireAuthorization(
      "pengeluaran",
      "cycle:read"
    );

    if (!auth.authorized) {
      return auth.response;
    }

    const { id } = await params;

    const data = await getPemasokById(id);

    return NextResponse.json(
      {
        success: true,
        message: "Detail pemasok berhasil diambil",
        data,
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "ID pemasok tidak valid",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    if (
      error instanceof Error &&
      error.message === "Pemasok tidak ditemukan"
    ) {
      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: 404 }
      );
    }

    console.error("GET detail pemasok error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil detail pemasok",
      },
      { status: 500 }
    );
  }
}

// PATCH: Memperbarui pemasok
export async function PATCH(
  request: NextRequest,
  { params }: RouteContext
) {
  try {
    const auth = await requireSystemAdmin();

    if (!auth.authorized) {
      return auth.response;
    }

    const { id } = await params;
    const nilaiLama = await getPemasokById(id);
    const body = await request.json();

    const data = await updatePemasok(id, body);

    await writeAuditTrail({
      nama_tabel: "pemasok",
      rekaman_id: data.pemasok_id,
      aksi: "UPDATE",
      actorId: auth.id_user,
      nilai_lama: nilaiLama,
      nilai_baru: data,
      alasan: "Perubahan data pemasok",
    });

    return NextResponse.json(
      {
        success: true,
        message: "Pemasok berhasil diperbarui",
        data,
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "ID atau data pemasok tidak valid",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    if (
      error instanceof Error &&
      error.message === "Pemasok tidak ditemukan"
    ) {
      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: 404 }
      );
    }

    if (error instanceof SyntaxError) {
      return NextResponse.json(
        {
          success: false,
          message: "Format JSON tidak valid",
        },
        { status: 400 }
      );
    }

    console.error("PATCH pemasok error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat memperbarui pemasok",
      },
      { status: 500 }
    );
  }
}

// DELETE: Menghapus pemasok
export async function DELETE(
  _request: NextRequest,
  { params }: RouteContext
) {
  try {
    const auth = await requireSystemAdmin();

    if (!auth.authorized) {
      return auth.response;
    }

    const { id } = await params;
    const nilaiLama = await getPemasokById(id);

    const data = await deletePemasok(id);

    await writeAuditTrail({
      nama_tabel: "pemasok",
      rekaman_id: data.pemasok_id,
      aksi: "DELETE",
      actorId: auth.id_user,
      nilai_lama: nilaiLama,
      nilai_baru: null,
      alasan: "Penghapusan data pemasok",
    });

    return NextResponse.json(
      {
        success: true,
        message: "Pemasok berhasil dihapus",
        data,
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "ID pemasok tidak valid",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    if (
      error instanceof Error &&
      error.message === "Pemasok tidak ditemukan"
    ) {
      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: 404 }
      );
    }

    console.error("DELETE pemasok error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat menghapus pemasok",
      },
      { status: 500 }
    );
  }
}