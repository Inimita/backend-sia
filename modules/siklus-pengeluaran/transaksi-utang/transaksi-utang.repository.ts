import { supabaseAdmin } from "@/lib/supabase/admin";

import type {
  FakturUtangRecord,
  ListTransaksiUtangOptions,
  PemasokUtangRecord,
  PenerimaanUtangRecord,
  PoUtangRecord,
  TransaksiUtangInsert,
  TransaksiUtangRecord,
} from "./transaksi-utang.types";

const UTANG_TABLE = "transaksi_utang";
const FAKTUR_TABLE = "faktur_pemasok";
const PO_TABLE = "pesanan_pembelian";
const PENERIMAAN_TABLE = "penerimaan_barang";
const PEMASOK_TABLE = "pemasok";

const UTANG_COLUMNS =
  "utang_id,faktur_id,po_id,penerimaan_id,tanggal_utang,tanggal_jatuh_tempo,jumlah_utang,jumlah_sisa,status_utang,dicatat_oleh";

const FAKTUR_COLUMNS =
  "faktur_id,pemasok_id,po_id,nomor_faktur,tanggal_faktur,tanggal_jatuh_tempo,total_faktur,status_pencocokan";

const PO_COLUMNS =
  "po_id,pemasok_id,no_po,status_persetujuan";

const PENERIMAAN_COLUMNS =
  "penerimaan_id,po_id,status_qc";

const PEMASOK_COLUMNS =
  "pemasok_id,kode_pemasok,nama_pemasok,termin_pembayaran";

function throwIfError(error: unknown): void {
  if (error) {
    throw error;
  }
}

export async function findAll(
  options: ListTransaksiUtangOptions,
) {
  let countQuery = supabaseAdmin
    .from(UTANG_TABLE)
    .select("utang_id", { count: "exact", head: true });

  let dataQuery = supabaseAdmin
    .from(UTANG_TABLE)
    .select(UTANG_COLUMNS)
    .order("utang_id", { ascending: false })
    .limit(options.limit + 1);

  if (options.faktur_id !== undefined) {
    countQuery = countQuery.eq("faktur_id", options.faktur_id);
    dataQuery = dataQuery.eq("faktur_id", options.faktur_id);
  }

  if (options.po_id !== undefined) {
    countQuery = countQuery.eq("po_id", options.po_id);
    dataQuery = dataQuery.eq("po_id", options.po_id);
  }

  if (options.status_utang !== undefined) {
    countQuery = countQuery.eq("status_utang", options.status_utang);
    dataQuery = dataQuery.eq("status_utang", options.status_utang);
  }

  if (options.tanggal_mulai !== undefined) {
    countQuery = countQuery.gte("tanggal_utang", options.tanggal_mulai);
    dataQuery = dataQuery.gte("tanggal_utang", options.tanggal_mulai);
  }

  if (options.tanggal_akhir !== undefined) {
    countQuery = countQuery.lte("tanggal_utang", options.tanggal_akhir);
    dataQuery = dataQuery.lte("tanggal_utang", options.tanggal_akhir);
  }

  if (options.cursor !== undefined) {
    dataQuery = dataQuery.lt("utang_id", options.cursor);
  }

  const [countResult, dataResult] = await Promise.all([
    countQuery,
    dataQuery,
  ]);

  throwIfError(countResult.error);
  throwIfError(dataResult.error);

  const rows = (dataResult.data ?? []) as unknown as TransaksiUtangRecord[];
  const hasMore = rows.length > options.limit;
  const items = rows.slice(0, options.limit);

  return {
    items,
    total: countResult.count ?? 0,
    nextCursor: hasMore
      ? items[items.length - 1]?.utang_id ?? null
      : null,
  };
}

export async function findById(
  id: number,
): Promise<TransaksiUtangRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(UTANG_TABLE)
    .select(UTANG_COLUMNS)
    .eq("utang_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as TransaksiUtangRecord | null;
}

export async function findByFakturId(
  fakturId: number,
): Promise<TransaksiUtangRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(UTANG_TABLE)
    .select(UTANG_COLUMNS)
    .eq("faktur_id", fakturId)
    .limit(1)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as TransaksiUtangRecord | null;
}

export async function findFaktur(
  id: number,
): Promise<FakturUtangRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(FAKTUR_TABLE)
    .select(FAKTUR_COLUMNS)
    .eq("faktur_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as FakturUtangRecord | null;
}

export async function findFakturByIds(
  ids: number[],
): Promise<FakturUtangRecord[]> {
  if (ids.length === 0) return [];

  const { data, error } = await supabaseAdmin
    .from(FAKTUR_TABLE)
    .select(FAKTUR_COLUMNS)
    .in("faktur_id", ids);

  throwIfError(error);

  return (data ?? []) as unknown as FakturUtangRecord[];
}

export async function findPo(
  id: number,
): Promise<PoUtangRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(PO_TABLE)
    .select(PO_COLUMNS)
    .eq("po_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as PoUtangRecord | null;
}

export async function findPoByIds(
  ids: number[],
): Promise<PoUtangRecord[]> {
  if (ids.length === 0) return [];

  const { data, error } = await supabaseAdmin
    .from(PO_TABLE)
    .select(PO_COLUMNS)
    .in("po_id", ids);

  throwIfError(error);

  return (data ?? []) as unknown as PoUtangRecord[];
}

export async function findPemasok(
  id: number,
): Promise<PemasokUtangRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(PEMASOK_TABLE)
    .select(PEMASOK_COLUMNS)
    .eq("pemasok_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as PemasokUtangRecord | null;
}

export async function findPemasokByIds(
  ids: number[],
): Promise<PemasokUtangRecord[]> {
  if (ids.length === 0) return [];

  const { data, error } = await supabaseAdmin
    .from(PEMASOK_TABLE)
    .select(PEMASOK_COLUMNS)
    .in("pemasok_id", ids);

  throwIfError(error);

  return (data ?? []) as unknown as PemasokUtangRecord[];
}

export async function findPenerimaan(
  id: number,
): Promise<PenerimaanUtangRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(PENERIMAAN_TABLE)
    .select(PENERIMAAN_COLUMNS)
    .eq("penerimaan_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as PenerimaanUtangRecord | null;
}

export async function create(
  input: TransaksiUtangInsert,
): Promise<TransaksiUtangRecord> {
  const { data, error } = await supabaseAdmin
    .from(UTANG_TABLE)
    .insert(input)
    .select(UTANG_COLUMNS)
    .single();

  throwIfError(error);

  return data as unknown as TransaksiUtangRecord;
}

/**
 * Mengubah status faktur menjadi Cocok hanya jika masih
 * Menunggu Pencocokan.
 */
export async function markFakturMatched(
  fakturId: number,
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from(FAKTUR_TABLE)
    .update({
      status_pencocokan: "Cocok",
      alasan_penahanan: null,
    })
    .eq("faktur_id", fakturId)
    .eq("status_pencocokan", "Menunggu Pencocokan")
    .select("faktur_id")
    .maybeSingle();

  throwIfError(error);

  return data !== null;
}

/**
 * Kompensasi jika update status faktur gagal setelah
 * transaksi utang berhasil dibuat.
 */
export async function deleteById(id: number): Promise<void> {
  const { error } = await supabaseAdmin
    .from(UTANG_TABLE)
    .delete()
    .eq("utang_id", id);

  throwIfError(error);
}