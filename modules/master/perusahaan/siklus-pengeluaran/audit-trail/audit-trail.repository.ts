import { supabaseAdmin } from "@/lib/supabase/admin";

import type {
  AuditTrailInsert,
  AuditTrailRecord,
  ListAuditTrailOptions,
} from "./audit-trail.types";

const TABLE = "jejak_audit";

const COLUMNS =
  "audit_id,nama_tabel,rekaman_id,aksi,nilai_lama,nilai_baru,alasan,pengguna_id,waktu_aksi";

function throwIfError(error: unknown): void {
  if (error) {
    throw error;
  }
}

export async function create(
  input: AuditTrailInsert,
): Promise<AuditTrailRecord> {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .insert(input)
    .select(COLUMNS)
    .single();

  throwIfError(error);

  return data as unknown as AuditTrailRecord;
}

export async function findById(
  id: number,
): Promise<AuditTrailRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select(COLUMNS)
    .eq("audit_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as AuditTrailRecord | null;
}

export async function findAll(
  options: ListAuditTrailOptions,
) {
  let countQuery = supabaseAdmin
    .from(TABLE)
    .select("audit_id", { count: "exact", head: true });

  let dataQuery = supabaseAdmin
    .from(TABLE)
    .select(COLUMNS)
    .order("audit_id", { ascending: false })
    .limit(options.limit + 1);

  if (options.nama_tabel !== undefined) {
    countQuery = countQuery.eq(
      "nama_tabel",
      options.nama_tabel,
    );

    dataQuery = dataQuery.eq(
      "nama_tabel",
      options.nama_tabel,
    );
  }

  if (options.rekaman_id !== undefined) {
    countQuery = countQuery.eq(
      "rekaman_id",
      options.rekaman_id,
    );

    dataQuery = dataQuery.eq(
      "rekaman_id",
      options.rekaman_id,
    );
  }

  if (options.pengguna_id !== undefined) {
    countQuery = countQuery.eq(
      "pengguna_id",
      options.pengguna_id,
    );

    dataQuery = dataQuery.eq(
      "pengguna_id",
      options.pengguna_id,
    );
  }

  if (options.aksi !== undefined) {
    countQuery = countQuery.eq("aksi", options.aksi);
    dataQuery = dataQuery.eq("aksi", options.aksi);
  }

  if (options.tanggal_mulai !== undefined) {
    const start = `${options.tanggal_mulai}T00:00:00`;

    countQuery = countQuery.gte("waktu_aksi", start);
    dataQuery = dataQuery.gte("waktu_aksi", start);
  }

  if (options.tanggal_akhir !== undefined) {
    const end = `${options.tanggal_akhir}T23:59:59.999`;

    countQuery = countQuery.lte("waktu_aksi", end);
    dataQuery = dataQuery.lte("waktu_aksi", end);
  }

  if (options.cursor !== undefined) {
    dataQuery = dataQuery.lt(
      "audit_id",
      options.cursor,
    );
  }

  const [countResult, dataResult] = await Promise.all([
    countQuery,
    dataQuery,
  ]);

  throwIfError(countResult.error);
  throwIfError(dataResult.error);

  const rows = (dataResult.data ?? []) as unknown as AuditTrailRecord[];

  const hasMore = rows.length > options.limit;
  const items = rows.slice(0, options.limit);

  return {
    items,
    total: countResult.count ?? 0,
    nextCursor: hasMore
      ? items[items.length - 1]?.audit_id ?? null
      : null,
  };
}