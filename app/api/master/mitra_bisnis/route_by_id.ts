
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import { requireSystemAdmin } from "@/lib/auth/authorize";

import {
  getMitraBisnisById,
  updateMitraBisnis,
  deleteMitraBisnis,
  MitraBisnisNotFoundError,
} from "@/modules/master/mitra_bisnis/mitra_bisnis.services";

type Context = {
  params: Promise<{ id: string }>;
};

// Validasi ID
function validateId(id: string): number | null {
  if (!/^[1-9]\d*$/.test(id)) {
    return null;
  }

  const parsedId = Number(id);

  if (!Number.isSafeInteger(parsedId)) {
    return null;
  }

  return parsedId;
}

// GET mitra berdasarkan ID
export async function GET(
  request: NextRequest,
  { params }: Context
) {
  const auth = await requireSystemAdmin();

  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { id } = await params;
    const parsedId = validateId(id);

    if (parsedId === null) {
      return NextResponse.json(
        {
          success: false,
          message: "ID mitra tidak valid",
        },
        { status: 400 }
      );
    }

    const data = await getMitraBisnisById(parsedId);

    return NextResponse.json(
      {
        success: true,
        message: "Data mitra bisnis berhasil ditemukan",
        data,
      },
      { status: 200 }
    );
  } catch (error) {
    if (error instanceof MitraBisnisNotFoundError) {
      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: 404 }
      );
    }

    console.error("GET MITRA BISNIS BY ID ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Gagal mengambil data mitra bisnis",
      },
      { status: 500 }
    );
  }
}

// PATCH update mitra
export async function PATCH(
  request: NextRequest,
  { params }: Context
) {
  const auth = await requireSystemAdmin();

  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { id } = await params;
    const parsedId = validateId(id);

    if (parsedId === null) {
      return NextResponse.json(
        {
          success: false,
          message: "ID mitra tidak valid",
        },
        { status: 400 }
      );
    }

    const body = await request.json();

    const data = await updateMitraBisnis(
      parsedId,
      body
    );

    return NextResponse.json(
      {
        success: true,
        message: "Mitra bisnis berhasil diperbarui",
        data,
      },
      { status: 200 }
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Validasi input gagal",
          errors: error.issues,
        },
        { status: 400 }
      );
    }

    if (error instanceof MitraBisnisNotFoundError) {
      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: 404 }
      );
    }

    console.error("PATCH MITRA BISNIS ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Gagal memperbarui mitra bisnis",
      },
      { status: 500 }
    );
  }
}

// DELETE mitra
export async function DELETE(
  request: NextRequest,
  { params }: Context
) {
  const auth = await requireSystemAdmin();

  if (!auth.authorized) {
    return auth.response;
  }

  try {
    const { id } = await params;
    const parsedId = validateId(id);

    if (parsedId === null) {
      return NextResponse.json(
        {
          success: false,
          message: "ID mitra tidak valid",
        },
        { status: 400 }
      );
    }

    await deleteMitraBisnis(parsedId);

    return NextResponse.json(
      {
        success: true,
        message: "Mitra bisnis berhasil dihapus",
      },
      { status: 200 }
    );
  } catch (error) {
    if (error instanceof MitraBisnisNotFoundError) {
      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: 404 }
      );
    }

    console.error("DELETE MITRA BISNIS ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Gagal menghapus mitra bisnis",
      },
      { status: 500 }
    );
  }
}