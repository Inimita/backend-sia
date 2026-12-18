import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireFinanceAccess, requireFinanceStaff } from "@/lib/auth/authorize";
import {
  AkuntansiError,
  getFinanceJournalDetail,
  updateOwnFinanceJournal,
} from "@/modules/akuntansi/akuntansi.service";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(_request: NextRequest, { params }: RouteContext) {
  try {
    const auth = await requireFinanceAccess();
    if (!auth.authorized) {
      return auth.response;
    }

    const { id } = await params;
    const data = await getFinanceJournalDetail(id);
    return NextResponse.json({
      success: true,
      data,
    });
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "ID jurnal tidak valid.",
          errors: error.issues,
        },
        { status: 400 },
      );
    }

    if (error instanceof AkuntansiError) {
      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: error.status },
      );
    }

    console.error("GET FINANCE JOURNAL DETAIL ERROR:", error);
    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil detail jurnal.",
      },
      { status: 500 },
    );
  }
}

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  try {
    const auth = await requireFinanceStaff();
    if (!auth.authorized) {
      return auth.response;
    }

    const { id } = await params;
    const body: unknown = await request.json();
    const data = await updateOwnFinanceJournal(id, body, auth.id_user);

    return NextResponse.json({
      success: true,
      message: "Draft jurnal berhasil diperbarui.",
      data,
    });
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          message: "Data pembaruan jurnal tidak valid.",
          errors: error.issues,
        },
        { status: 400 },
      );
    }

    if (error instanceof SyntaxError) {
      return NextResponse.json(
        {
          success: false,
          message: "Format JSON tidak valid.",
        },
        { status: 400 },
      );
    }

    if (error instanceof AkuntansiError) {
      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: error.status },
      );
    }

    console.error("PATCH FINANCE JOURNAL ERROR:", error);
    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat memperbarui jurnal.",
      },
      { status: 500 },
    );
  }
}
