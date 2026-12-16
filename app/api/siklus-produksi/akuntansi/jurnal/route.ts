
import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";

import {
  requireFinanceCycleRead,
  requireNonFinanceMutationAuthorization,
} from "@/lib/auth/authorize";
import { writeAuditTrail } from "@/modules/siklus-pengeluaran/audit-trail/audit-trail.writer";

import {
  createDraftJurnalProduksi,
  createJurnalProduksiSchema,
  JurnalProduksiValidationError,
  listJurnalProduksi,
} from "@/modules/produksi/akuntansi/jurnal.service";
import type { JurnalProduksiListOptions } from "@/modules/produksi/akuntansi/jurnal.types";

const jurnalListQuerySchema = z
  .object({
    status: z.enum(["Draft", "Diposting"]).optional(),
    tanggal_mulai: z.iso.date().optional(),
    tanggal_akhir: z.iso.date().optional(),
    limit: z.coerce.number().int().positive().max(100).default(20),
    cursor: z.coerce.number().int().positive().optional(),
  })
  .refine(
    ({ tanggal_mulai, tanggal_akhir }) =>
      !tanggal_mulai ||
      !tanggal_akhir ||
      tanggal_mulai <= tanggal_akhir,
    {
      message: "tanggal_mulai tidak boleh lebih besar daripada tanggal_akhir.",
      path: ["tanggal_mulai"],
    },
  );

function errorMessage(error: unknown): string {
  if (error instanceof ZodError) {
    return error.issues.map((issue) => issue.message).join("; ");
  }

  return error instanceof Error
    ? error.message
    : "Terjadi kesalahan pada server.";
}

// GET: Daftar jurnal produksi
export async function GET(request: NextRequest) {
  try {
    const auth = await requireFinanceCycleRead("produksi", "journals:read");
    if (!auth.authorized) return auth.response;

    const params = request.nextUrl.searchParams;
    const parsedQuery = jurnalListQuerySchema.safeParse({
      status: params.get("status") ?? undefined,
      tanggal_mulai: params.get("tanggal_mulai") ?? undefined,
      tanggal_akhir: params.get("tanggal_akhir") ?? undefined,
      limit: params.get("limit") ?? undefined,
      cursor: params.get("cursor") ?? undefined,
    });

    if (!parsedQuery.success) {
      return NextResponse.json(
        {
          success: false,
          message: parsedQuery.error.issues
            .map((issue) => issue.message)
            .join("; "),
        },
        { status: 400 },
      );
    }

    const query: JurnalProduksiListOptions = parsedQuery.data;

    const data = await listJurnalProduksi(query);

    return NextResponse.json(
      {
        success: true,
        message: "Daftar jurnal produksi berhasil diambil.",
        data,
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("[GET_JURNAL_PRODUKSI]", error);
    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat mengambil daftar jurnal produksi.",
      },
      { status: 500 },
    );
  }
}

// POST: Membuat jurnal produksi berstatus Draft
export async function POST(request: NextRequest) {
  try {
    const auth = await requireNonFinanceMutationAuthorization(
      "produksi",
      "journals:write",
    );
    if (!auth.authorized) return auth.response;

    let body: unknown;
    try {
      body = await request.json();
    } catch (error) {
      if (error instanceof SyntaxError) {
        return NextResponse.json(
          {
            success: false,
            message: "Format JSON tidak valid.",
          },
          { status: 400 },
        );
      }

      throw error;
    }

    const parsedBody = createJurnalProduksiSchema.safeParse(body);
    if (!parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          message: parsedBody.error.issues
            .map((issue) => issue.message)
            .join("; "),
        },
        { status: 400 },
      );
    }

    const actorId = auth.context.id_user;

    const data = await createDraftJurnalProduksi(
      parsedBody.data,
      actorId,
    );

    await writeAuditTrail({
      nama_tabel: "jurnal",
      rekaman_id: data.jurnal_id,
      aksi: "CREATE",
      actorId,
      nilai_baru: data,
    });

    return NextResponse.json(
      {
        success: true,
        message: "Draft jurnal produksi berhasil dibuat.",
        data,
      },
      { status: 201 },
    );
  } catch (error) {
    console.error("[POST_JURNAL_PRODUKSI]", error);

    if (
      error instanceof ZodError ||
      error instanceof JurnalProduksiValidationError
    ) {
      return NextResponse.json(
        {
          success: false,
          message: errorMessage(error),
        },
        { status: 400 },
      );
    }

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan saat membuat jurnal produksi.",
      },
      { status: 500 },
    );
  }
}
