import { NextResponse } from "next/server";
import { requireFinanceAccess } from "@/lib/auth/authorize";
import {
  AkuntansiError,
  listFinanceJournals,
} from "@/modules/akuntansi/akuntansi.service";
import { ensureRevenueSeedJournals } from "@/src/server/revenue/adapters/core-transaction.adapter.js";

export async function GET() {
  try {
    const auth = await requireFinanceAccess();
    if (!auth.authorized) {
      return auth.response;
    }

    try {
      await ensureRevenueSeedJournals();
    } catch (seedErr) {
      console.warn("[finance/journals] Revenue seed check skipped:", seedErr);
    }

    const data = await listFinanceJournals(auth.id_user);
    return NextResponse.json({
      success: true,
      data,
    });
  } catch (error: unknown) {
    if (error instanceof AkuntansiError) {
      return NextResponse.json(
        {
          success: false,
          message: error.message,
        },
        { status: error.status },
      );
    }

    console.error("GET FINANCE JOURNALS ERROR:", error);
    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil daftar jurnal.",
      },
      { status: 500 },
    );
  }
}
