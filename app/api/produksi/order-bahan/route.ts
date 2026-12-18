
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import { requireAuthorization } from "@/lib/auth/authorize";
import * as service from "@/modules/siklus-pengeluaran/permintaan-bahan/permintaan-bahan.service";
import { supabaseAdmin } from "@/lib/supabase/admin";

const FPBB_ELIGIBLE_ORDER_STATUSES = new Set([
  "Kekurangan bahan",
  "Menunggu bahan (FPBB)",
  "Perlu ditinjau",
  "Menunggu tinjauan",
  "Draft",
]);

function jakartaToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
}

class FpbbValidationError extends Error {}

/**
 * FPBB wajib merujuk order produksi yang ada dan tanggal kebutuhan tidak boleh mundur,
 * supaya permintaan di Pengeluaran selalu tersambung ke order di Produksi.
 */
async function validateFpbbAgainstOrder(body: Record<string, unknown>) {
  const orderId = String(body.no_perintah_produksi ?? "").trim();
  if (!orderId) {
    throw new FpbbValidationError("Pilih order produksi yang membutuhkan bahan ini.");
  }
  const { data: order, error } = await supabaseAdmin
    .from("production_order")
    .select("id_order, status_order")
    .eq("id_order", orderId)
    .maybeSingle();
  if (error) throw error;
  if (!order) {
    throw new FpbbValidationError(
      `Order produksi ${orderId} tidak ditemukan. Pilih nomor order dari daftar.`,
    );
  }
  if (!FPBB_ELIGIBLE_ORDER_STATUSES.has(String(order.status_order))) {
    throw new FpbbValidationError(
      `Order ${orderId} berstatus "${order.status_order}", tidak lagi membutuhkan FPBB.`,
    );
  }
  const neededDate = String(body.tanggal_dibutuhkan ?? "");
  if (neededDate && neededDate < jakartaToday()) {
    throw new FpbbValidationError("Tanggal dibutuhkan tidak boleh sebelum hari ini.");
  }
  return orderId;
}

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

  if (error instanceof SyntaxError) {
    return NextResponse.json(
      { message: "Format JSON tidak valid" },
      { status: 400 },
    );
  }

  const databaseError = error as {
    code?: string;
    message?: string;
  };

  if (databaseError.code === "23505") {
    return NextResponse.json(
      { message: "Nomor atau data FPBB sudah digunakan" },
      { status: 409 },
    );
  }

  if (databaseError.code === "23503") {
    return NextResponse.json(
      { message: "Data bahan atau pengguna tidak ditemukan" },
      { status: 400 },
    );
  }

  console.error("Order Bahan API Error:", error);

  return NextResponse.json(
    { message: "Terjadi kesalahan pada server" },
    { status: 500 },
  );
}

// GET /api/produksi/order-bahan
// Semua pengguna yang memiliki akses baca Siklus Produksi boleh melihat FPBB.
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuthorization(
      "produksi",
      "cycle:read",
    );

    if (!auth.authorized) {
      return auth.response;
    }

    const params = request.nextUrl.searchParams;

    const result = await service.getPermintaanBahan({
      status: params.get("status") ?? undefined,
      pemohon_id: params.get("pemohon_id") ?? undefined,
      limit: params.get("limit") ?? undefined,
      cursor: params.get("cursor") ?? undefined,
    });

    return NextResponse.json(
      {
        message: "Daftar FPBB berhasil diambil",
        data: result,
      },
      { status: 200 },
    );
  } catch (error) {
    return handleError(error);
  }
}

// POST /api/produksi/order-bahan
// Hanya PPIC yang boleh membuat FPBB.
export async function POST(request: NextRequest) {
  const auth = await requireAuthorization("produksi", "ppic:manage");

  if (!auth.authorized) {
    const body = await auth.response.clone().json();

    console.log("FPBB AUTH DEBUG:", {
      authorized: auth.authorized,
      response: body,
    });

    return auth.response;
  }

  try {
    const body = await request.json();
    const orderId = await validateFpbbAgainstOrder(body ?? {});

    const data = await service.createPermintaanBahan(
      { ...body, no_perintah_produksi: orderId },
      auth.context.id_user
    );

    // Sambungkan order produksi ke FPBB yang baru dibuat.
    const noPermintaan = (data as { no_permintaan?: string | null })?.no_permintaan ?? null;
    const { error: linkError } = await supabaseAdmin
      .from("production_order")
      .update({ fpbb_reference: noPermintaan, status_order: "Menunggu bahan (FPBB)" })
      .eq("id_order", orderId);
    if (linkError) console.error("LINK FPBB TO ORDER ERROR:", linkError);

    return NextResponse.json(
      {
        message: "FPBB berhasil dibuat",
        data,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("CREATE FPBB ERROR:", error);
    if (error instanceof FpbbValidationError) {
      return NextResponse.json({ message: error.message }, { status: 400 });
    }
    return handleError(error);
  }
}