import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  deletePemasok,
  getPemasokById,
  PemasokNotFoundError,
  updatePemasok,
} from "@/modules/master/perusahaan/siklus-pengeluaran/pemasok/pemasok.service";

type Context = {
  params: Promise<{
    id: string;
  }>;
};

/**
 * Membentuk response error API.
 */
function handleError(error: unknown) {
  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        message: "Validasi data gagal",
        errors: error.issues,
      },
      { status: 400 },
    );
  }

  if (error instanceof PemasokNotFoundError) {
    return NextResponse.json(
      { message: error.message },
      { status: 404 },
    );
  }

  const databaseError = error as {
    code?: string;
    message?: string;
  };

  if (
    databaseError.code === "23505" ||
    databaseError.code === "23503"
  ) {
    return NextResponse.json(
      {
        message:
          databaseError.code === "23505"
            ? "Data pemasok sudah digunakan"
            : "Pemasok tidak dapat dihapus karena masih digunakan oleh transaksi lain",
      },
      { status: 409 },
    );
  }

  if (error instanceof SyntaxError) {
    return NextResponse.json(
      { message: "Format JSON request tidak valid" },
      { status: 400 },
    );
  }

  console.error("Pemasok API error:", error);

  return NextResponse.json(
    { message: "Terjadi kesalahan pada server" },
    { status: 500 },
  );
}

/**
 * GET berdasarkan ID pemasok.
 */
export async function GET(
  _request: NextRequest,
  { params }: Context,
) {
  try {
    const { id } = await params;

    const data = await getPemasokById(id);

    return NextResponse.json(
      {
        message: "Data pemasok berhasil diambil",
        data,
      },
      { status: 200 },
    );
  } catch (error) {
    return handleError(error);
  }
}

/**
 * PATCH berdasarkan ID pemasok.
 */
export async function PATCH(
  request: NextRequest,
  { params }: Context,
) {
  try {
    const { id } = await params;

    const body: unknown = await request.json();

    const data = await updatePemasok(id, body);

    return NextResponse.json(
      {
        message: "Pemasok berhasil diperbarui",
        data,
      },
      { status: 200 },
    );
  } catch (error) {
    return handleError(error);
  }
}

/**
 * DELETE berdasarkan ID pemasok.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: Context,
) {
  try {
    const { id } = await params;

    const data = await deletePemasok(id);

    return NextResponse.json(
      {
        message: "Pemasok berhasil dihapus",
        data,
      },
      { status: 200 },
    );
  } catch (error) {
    return handleError(error);
  }
}