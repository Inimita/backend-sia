import { supabaseAdmin } from "@/lib/supabase/admin";

import type {
  CreatePemasokInput,
  DeletedPemasok,
  Pemasok,
  PemasokListQuery,
  UpdatePemasokInput,
} from "./pemasok.types";

const COLUMNS =
  "pemasok_id,kode_pemasok,nama_pemasok,jenis_pemasok,alamat,nomor_pajak,termin_pembayaran,status_kualifikasi,legalitas_berlaku_sampai,skor_kualitas,skor_pengiriman,status";

/**
 * Membersihkan karakter khusus agar nilai pencarian
 * tidak merusak sintaks filter OR PostgREST.
 */
function sanitizeSearch(value: string): string {
  return value.replace(/[,%()_*\\]/g, " ").trim();
}

/**
 * Menghasilkan filter pencarian untuk nama, kode,
 * dan nomor pajak pemasok.
 */
function createSearchFilter(search: string): string | null {
  const term = sanitizeSearch(search);

  if (!term) {
    return null;
  }

  return [
    `nama_pemasok.ilike.%${term}%`,
    `kode_pemasok.ilike.%${term}%`,
    `nomor_pajak.ilike.%${term}%`,
  ].join(",");
}

/**
 * Mengambil daftar pemasok dengan pencarian
 * dan pagination berdasarkan pemasok_id.
 *
 * Total dihitung tanpa filter cursor sehingga
 * menunjukkan jumlah keseluruhan hasil pencarian.
 */
export async function findAll(query: PemasokListQuery) {
  const searchFilter = query.search
    ? createSearchFilter(query.search)
    : null;

  const countRequest = supabaseAdmin
    .from("pemasok")
    .select("pemasok_id", {
      count: "exact",
      head: true,
    });

  const dataRequest = supabaseAdmin
    .from("pemasok")
    .select(COLUMNS)
    .order("pemasok_id", {
      ascending: true,
    })
    .limit(query.limit + 1);

  if (searchFilter) {
    countRequest.or(searchFilter);
    dataRequest.or(searchFilter);
  }

  if (query.cursor !== undefined) {
    dataRequest.gt("pemasok_id", query.cursor);
  }

  const [countResult, dataResult] = await Promise.all([
    countRequest,
    dataRequest,
  ]);

  if (countResult.error) {
    throw countResult.error;
  }

  if (dataResult.error) {
    throw dataResult.error;
  }

  const rows = (dataResult.data ?? []) as unknown as Pemasok[];

  const hasMore = rows.length > query.limit;

  const items = rows.slice(0, query.limit);

  const lastItem = items[items.length - 1];

  const nextCursor =
    hasMore && lastItem
      ? String(lastItem.pemasok_id)
      : null;

  return {
    items,
    total: countResult.count ?? 0,
    nextCursor,
  };
}

/**
 * Mengambil satu pemasok berdasarkan ID.
 */
export async function findById(
  id: number,
): Promise<Pemasok | null> {
  const { data, error } = await supabaseAdmin
    .from("pemasok")
    .select(COLUMNS)
    .eq("pemasok_id", id)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data as unknown as Pemasok | null;
}

/**
 * Menambahkan pemasok baru.
 */
export async function create(
  input: CreatePemasokInput,
): Promise<Pemasok> {
  const { data, error } = await supabaseAdmin
    .from("pemasok")
    .insert(input)
    .select(COLUMNS)
    .single();

  if (error) {
    throw error;
  }

  return data as unknown as Pemasok;
}

/**
 * Memperbarui data pemasok.
 */
export async function update(
  id: number,
  input: UpdatePemasokInput,
): Promise<Pemasok | null> {
  const { data, error } = await supabaseAdmin
    .from("pemasok")
    .update(input)
    .eq("pemasok_id", id)
    .select(COLUMNS)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data as unknown as Pemasok | null;
}

/**
 * Menghapus pemasok.
 *
 * Penghapusan dapat ditolak database apabila pemasok
 * masih direferensikan oleh transaksi lain.
 */
export async function remove(
  id: number,
): Promise<DeletedPemasok | null> {
  const { data, error } = await supabaseAdmin
    .from("pemasok")
    .delete()
    .eq("pemasok_id", id)
    .select("pemasok_id")
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data as unknown as DeletedPemasok | null;
}