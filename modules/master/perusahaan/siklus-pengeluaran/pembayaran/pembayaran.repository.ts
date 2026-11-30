import { randomUUID } from "node:crypto";

import { supabaseAdmin } from "@/lib/supabase/admin";

import type {
  AlokasiPembayaranInsert,
  AlokasiPembayaranRecord,
  ListPembayaranOptions,
  PembayaranInsert,
  PembayaranRecord,
  TransaksiUtangForPayment,
  UpdateSaldoUtangInput,
} from "./pembayaran.types";

const PEMBAYARAN_TABLE = "pembayaran";
const ALOKASI_TABLE = "alokasi_pembayaran_utang";
const UTANG_TABLE = "transaksi_utang";

const PEMBAYARAN_COLUMNS =
  "pembayaran_id,no_pembayaran,tanggal_pembayaran,jumlah_pembayaran,rekening_bank,referensi_pembayaran,diotorisasi_oleh,dibayar_oleh,berkas_bukti";

const ALOKASI_COLUMNS =
  "alokasi_id,pembayaran_id,utang_id,jumlah_alokasi";

const UTANG_COLUMNS =
  "utang_id,faktur_id,jumlah_utang,jumlah_sisa,status_utang";

function throwIfError(error: unknown): void {
  if (error) {
    throw error;
  }
}

function getTodayJakarta(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );

  return `${values.year}-${values.month}-${values.day}`;
}

function generatePaymentNumber(): string {
  const date = getTodayJakarta().replaceAll("-", "");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();

  return `PAY-${date}-${suffix}`;
}

export function getTodayPaymentDate(): string {
  return getTodayJakarta();
}

export async function findAll(
  options: ListPembayaranOptions,
) {
  let countQuery = supabaseAdmin
    .from(PEMBAYARAN_TABLE)
    .select("pembayaran_id", { count: "exact", head: true });

  let dataQuery = supabaseAdmin
    .from(PEMBAYARAN_TABLE)
    .select(PEMBAYARAN_COLUMNS)
    .order("pembayaran_id", { ascending: false })
    .limit(options.limit + 1);

  if (options.tanggal_mulai !== undefined) {
    countQuery = countQuery.gte(
      "tanggal_pembayaran",
      options.tanggal_mulai,
    );

    dataQuery = dataQuery.gte(
      "tanggal_pembayaran",
      options.tanggal_mulai,
    );
  }

  if (options.tanggal_akhir !== undefined) {
    countQuery = countQuery.lte(
      "tanggal_pembayaran",
      options.tanggal_akhir,
    );

    dataQuery = dataQuery.lte(
      "tanggal_pembayaran",
      options.tanggal_akhir,
    );
  }

  if (options.cursor !== undefined) {
    dataQuery = dataQuery.lt(
      "pembayaran_id",
      options.cursor,
    );
  }

  const [countResult, dataResult] = await Promise.all([
    countQuery,
    dataQuery,
  ]);

  throwIfError(countResult.error);
  throwIfError(dataResult.error);

  const rows = (dataResult.data ?? []) as unknown as PembayaranRecord[];
  const hasMore = rows.length > options.limit;
  const items = rows.slice(0, options.limit);

  return {
    items,
    total: countResult.count ?? 0,
    nextCursor: hasMore
      ? items[items.length - 1]?.pembayaran_id ?? null
      : null,
  };
}

export async function findById(
  id: number,
): Promise<PembayaranRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(PEMBAYARAN_TABLE)
    .select(PEMBAYARAN_COLUMNS)
    .eq("pembayaran_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as PembayaranRecord | null;
}

export async function findAllocations(
  pembayaranId: number,
): Promise<AlokasiPembayaranRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(ALOKASI_TABLE)
    .select(ALOKASI_COLUMNS)
    .eq("pembayaran_id", pembayaranId)
    .order("alokasi_id", { ascending: true });

  throwIfError(error);

  return (data ?? []) as unknown as AlokasiPembayaranRecord[];
}

export async function findDebts(
  debtIds: number[],
): Promise<TransaksiUtangForPayment[]> {
  if (debtIds.length === 0) {
    return [];
  }

  const { data, error } = await supabaseAdmin
    .from(UTANG_TABLE)
    .select(UTANG_COLUMNS)
    .in("utang_id", debtIds);

  throwIfError(error);

  return (data ?? []) as unknown as TransaksiUtangForPayment[];
}

export async function createPayment(
  input: Omit<PembayaranInsert, "no_pembayaran">,
): Promise<PembayaranRecord> {
  const { data, error } = await supabaseAdmin
    .from(PEMBAYARAN_TABLE)
    .insert({
      ...input,
      no_pembayaran: generatePaymentNumber(),
    })
    .select(PEMBAYARAN_COLUMNS)
    .single();

  throwIfError(error);

  return data as unknown as PembayaranRecord;
}

export async function createAllocations(
  rows: AlokasiPembayaranInsert[],
): Promise<AlokasiPembayaranRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(ALOKASI_TABLE)
    .insert(rows)
    .select(ALOKASI_COLUMNS);

  throwIfError(error);

  return (data ?? []) as unknown as AlokasiPembayaranRecord[];
}

/**
 * Update saldo dengan optimistic condition:
 * hanya berhasil jika saldo dan status masih sama
 * dengan data yang sebelumnya dibaca.
 */
export async function compareAndSetDebtBalance(
  input: UpdateSaldoUtangInput,
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from(UTANG_TABLE)
    .update({
      jumlah_sisa: input.jumlah_sisa_baru,
      status_utang: input.status_baru,
    })
    .eq("utang_id", input.utang_id)
    .eq("jumlah_sisa", input.jumlah_sisa_lama)
    .eq("status_utang", input.status_lama)
    .select("utang_id")
    .maybeSingle();

  throwIfError(error);

  return data !== null;
}

/**
 * Hapus header pembayaran.
 * Alokasi ikut terhapus melalui ON DELETE CASCADE.
 */
export async function deletePayment(
  pembayaranId: number,
): Promise<void> {
  const { error } = await supabaseAdmin
    .from(PEMBAYARAN_TABLE)
    .delete()
    .eq("pembayaran_id", pembayaranId);

  throwIfError(error);
}