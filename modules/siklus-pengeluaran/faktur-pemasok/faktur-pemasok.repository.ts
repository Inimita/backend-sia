
import { supabaseAdmin } from "@/lib/supabase/admin";

import type {
  DetailFakturPemasokInsert,
  DetailFakturPemasokRecord,
  FakturPemasokInsert,
  FakturPemasokRecord,
  ListFakturPemasokOptions,
  PemasokFakturRecord,
} from "./faktur-pemasok.types";

const FAKTUR_TABLE = "faktur_pemasok";
const DETAIL_TABLE = "detail_faktur_pemasok";
const PEMASOK_TABLE = "pemasok";

const FAKTUR_COLUMNS =
  "faktur_id,pemasok_id,po_id,nomor_faktur,tanggal_faktur,tanggal_jatuh_tempo,subtotal,jumlah_pajak,total_faktur,status_pencocokan,alasan_penahanan,dicatat_oleh";
const DETAIL_COLUMNS =
  "detail_faktur_id,faktur_id,bahan_id,jumlah_ditagihkan,harga_satuan,subtotal";

function throwIfError(error: unknown): void {
  if (error) {
    throw error;
  }
}

export async function findAll(
  options: ListFakturPemasokOptions,
) {
  let countQuery = supabaseAdmin
    .from(FAKTUR_TABLE)
    .select("faktur_id", { count: "exact", head: true });

  let dataQuery = supabaseAdmin
    .from(FAKTUR_TABLE)
    .select(FAKTUR_COLUMNS)
    .order("faktur_id", { ascending: false })
    .limit(options.limit + 1);

  if (options.pemasok_id !== undefined) {
    countQuery = countQuery.eq("pemasok_id", options.pemasok_id);
    dataQuery = dataQuery.eq("pemasok_id", options.pemasok_id);
  }

  if (options.status_pencocokan !== undefined) {
    countQuery = countQuery.eq(
      "status_pencocokan",
      options.status_pencocokan,
    );
    dataQuery = dataQuery.eq(
      "status_pencocokan",
      options.status_pencocokan,
    );
  }

  if (options.tanggal_mulai !== undefined) {
    countQuery = countQuery.gte("tanggal_faktur", options.tanggal_mulai);
    dataQuery = dataQuery.gte("tanggal_faktur", options.tanggal_mulai);
  }

  if (options.tanggal_akhir !== undefined) {
    countQuery = countQuery.lte("tanggal_faktur", options.tanggal_akhir);
    dataQuery = dataQuery.lte("tanggal_faktur", options.tanggal_akhir);
  }

  if (options.cursor !== undefined) {
    dataQuery = dataQuery.lt("faktur_id", options.cursor);
  }

  const [countResult, dataResult] = await Promise.all([
    countQuery,
    dataQuery,
  ]);

  throwIfError(countResult.error);
  throwIfError(dataResult.error);

  const rows = (dataResult.data ?? []) as unknown as FakturPemasokRecord[];
  const hasMore = rows.length > options.limit;
  const items = rows.slice(0, options.limit);

  return {
    items,
    total: countResult.count ?? 0,
    nextCursor: hasMore
      ? items[items.length - 1]?.faktur_id ?? null
      : null,
  };
}

export async function findById(
  id: number,
): Promise<FakturPemasokRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(FAKTUR_TABLE)
    .select(FAKTUR_COLUMNS)
    .eq("faktur_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as FakturPemasokRecord | null;
}

export async function findDetails(
  fakturId: number,
): Promise<DetailFakturPemasokRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(DETAIL_TABLE)
    .select(DETAIL_COLUMNS)
    .eq("faktur_id", fakturId)
    .order("detail_faktur_id", { ascending: true });

  throwIfError(error);

  return (data ?? []) as unknown as DetailFakturPemasokRecord[];
}

export async function findPemasok(
  id: number,
): Promise<PemasokFakturRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(PEMASOK_TABLE)
    .select("pemasok_id,kode_pemasok,nama_pemasok,status")
    .eq("pemasok_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as PemasokFakturRecord | null;
}

export async function findBySupplierAndInvoiceNumber(
  supplierId: number,
  invoiceNumber: string,
): Promise<FakturPemasokRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(FAKTUR_TABLE)
    .select(FAKTUR_COLUMNS)
    .eq("pemasok_id", supplierId)
    .eq("nomor_faktur", invoiceNumber)
    .limit(1)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as FakturPemasokRecord | null;
}

export async function create(
  input: FakturPemasokInsert,
): Promise<FakturPemasokRecord> {
  const { data, error } = await supabaseAdmin
    .from(FAKTUR_TABLE)
    .insert(input)
    .select(FAKTUR_COLUMNS)
    .single();

  throwIfError(error);

  return data as unknown as FakturPemasokRecord;
}

export async function createDetails(
  details: DetailFakturPemasokInsert[],
): Promise<DetailFakturPemasokRecord[]> {
  if (details.length === 0) {
    throw new Error("Faktur harus memiliki minimal satu detail bahan");
  }

  const { data, error } = await supabaseAdmin
    .from(DETAIL_TABLE)
    .insert(details)
    .select(DETAIL_COLUMNS);

  throwIfError(error);

  return (data ?? []) as unknown as DetailFakturPemasokRecord[];
}

export async function deleteById(fakturId: number): Promise<void> {
  const { error } = await supabaseAdmin
    .from(FAKTUR_TABLE)
    .delete()
    .eq("faktur_id", fakturId);

  throwIfError(error);
}

export async function hold(
  fakturId: number,
  reason: string,
): Promise<FakturPemasokRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(FAKTUR_TABLE)
    .update({
      status_pencocokan: "Ditahan",
      alasan_penahanan: reason,
    })
    .eq("faktur_id", fakturId)
    .eq("status_pencocokan", "Menunggu Pencocokan")
    .select(FAKTUR_COLUMNS)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as FakturPemasokRecord | null;
}
