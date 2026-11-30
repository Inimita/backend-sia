import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import {
  createPemasok,
  getAllPemasok,
} from "@/modules/master/perusahaan/siklus-pengeluaran/pemasok/pemasok.service";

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
            : "Pemasok tidak dapat diproses karena masih memiliki relasi dengan data lain",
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
 * GET /api/master/perusahaan/siklus%20pengeluaran/pemasok
 *
 * Mengambil daftar pemasok.
 *
 * Query:
 * - search
 * - cursor
 * - limit
 */
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;

    const query = {
      search: searchParams.get("search") ?? undefined,
      cursor: searchParams.get("cursor") ?? undefined,
      limit: searchParams.get("limit") ?? undefined,
    };

    const result = await getAllPemasok(query);

    return NextResponse.json(
      {
        message: "Data pemasok berhasil diambil",
        ...result,
      },
      { status: 200 },
    );
  } catch (error) {
    return handleError(error);
  }
}

/**
 * POST /api/master/perusahaan/siklus%20pengeluaran/pemasok
 *
 * Membuat pemasok baru.
 */
export async function POST(request: NextRequest) {
  try {
    const body: unknown = await request.json();

    const data = await createPemasok(body);

    return NextResponse.json(
      {
        message: "Pemasok berhasil ditambahkan",
        data,
      },
      { status: 201 },
    );
  } catch (error) {
    return handleError(error);
  }
}