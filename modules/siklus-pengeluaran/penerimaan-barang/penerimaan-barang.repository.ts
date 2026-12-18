import { randomUUID } from "node:crypto";

import { supabaseAdmin } from "@/lib/supabase/admin";

import type {
  BahanStokRecord,
  DetailPenerimaanInsert,
  DetailPenerimaanRecord,
  ListPenerimaanOptions,
  PenerimaanRecord,
  PenerimaanWithDetails,
  PoDetailPenerimaanRecord,
  PoPenerimaanRecord,
} from "./penerimaan-barang.types";

const HEADER_TABLE = "penerimaan_barang";
const DETAIL_TABLE = "detail_penerimaan_barang";
const PO_TABLE = "pesanan_pembelian";
const PO_DETAIL_TABLE = "detail_po";
const MATERIAL_TABLE = "bahan";
const USER_TABLE = "users";

const HEADER_COLUMNS =
  "penerimaan_id,no_penerimaan,po_id,tanggal_penerimaan,nomor_surat_jalan,diterima_oleh,status_qc,qc_oleh,tanggal_qc,catatan_selisih";
const DETAIL_COLUMNS =
  "detail_penerimaan_id,penerimaan_id,bahan_id,jumlah_dipesan,jumlah_diterima,jumlah_lolos,jumlah_ditolak,nomor_batch,lokasi_penyimpanan";

function throwIfError(error: unknown): void {
  if (error) {
    throw error;
  }
}

function getJakartaDate(): string {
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

function generateReceiptNumber(): string {
  const date = getJakartaDate().replace(/-/g, "");
  const suffix = randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();

  return `GR-${date}-${suffix}`;
}

export async function findAll(options: ListPenerimaanOptions) {
  let countQuery = supabaseAdmin
    .from(HEADER_TABLE)
    .select("penerimaan_id", { count: "exact", head: true });

  let dataQuery = supabaseAdmin
    .from(HEADER_TABLE)
    .select(HEADER_COLUMNS)
    .order("penerimaan_id", { ascending: false })
    .limit(options.limit + 1);

  if (options.po_id !== undefined) {
    countQuery = countQuery.eq("po_id", options.po_id);
    dataQuery = dataQuery.eq("po_id", options.po_id);
  }

  if (options.status_qc !== undefined) {
    countQuery = countQuery.eq("status_qc", options.status_qc);
    dataQuery = dataQuery.eq("status_qc", options.status_qc);
  }

  if (options.cursor !== undefined) {
    dataQuery = dataQuery.lt("penerimaan_id", options.cursor);
  }

  const [countResult, dataResult] = await Promise.all([
    countQuery,
    dataQuery,
  ]);

  throwIfError(countResult.error);
  throwIfError(dataResult.error);

  const rows = (dataResult.data ?? []) as unknown as PenerimaanRecord[];
  const hasMore = rows.length > options.limit;
  const items = rows.slice(0, options.limit);

  const detailsByReceipt = await Promise.all(
    items.map(async (item) => {
      const details = await findDetails(item.penerimaan_id);

      const materials = await findMaterials(
        details.map((detail) => detail.bahan_id),
      );

      const materialById = new Map(
        materials.map((material) => [
          material.bahan_id,
          material,
        ]),
      );

      return {
        ...item,
        details: details.map((detail) => ({
          ...detail,
          bahan: materialById.get(detail.bahan_id) ?? null,
        })),
      };
    }),
  );

    const users = await findUsersByIds(
    items
      .map((item) => item.qc_oleh)
      .filter((id): id is number => id !== null),
  );

  const userById = new Map(
    users.map((user) => [user.id_user, user]),
  );

  const enrichedItems = detailsByReceipt.map((item) => ({
    ...item,
    qc_user: item.qc_oleh
      ? userById.get(item.qc_oleh) ?? null
      : null,
  }));

  return {
    items: enrichedItems,
    total: countResult.count ?? 0,
    nextCursor: hasMore
      ? items[items.length - 1]?.penerimaan_id ?? null
      : null,
  };
}

export async function findUsersByIds(ids: number[]) {
  const uniqueIds = [...new Set(ids.filter((id) => id > 0))];

  if (uniqueIds.length === 0) {
    return [];
  }

  const { data, error } = await supabaseAdmin
    .from(USER_TABLE)
    .select("id_user,nama_lengkap")
    .in("id_user", uniqueIds);

  throwIfError(error);

  return data ?? [];
}

export async function findById(
  id: number,
): Promise<PenerimaanRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(HEADER_TABLE)
    .select(HEADER_COLUMNS)
    .eq("penerimaan_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as PenerimaanRecord | null;
}

export async function findDetails(
  receiptId: number,
): Promise<DetailPenerimaanRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(DETAIL_TABLE)
    .select(DETAIL_COLUMNS)
    .eq("penerimaan_id", receiptId)
    .order("detail_penerimaan_id", { ascending: true });

  throwIfError(error);

  return (data ?? []) as unknown as DetailPenerimaanRecord[];
}

export async function findPo(
  poId: number,
): Promise<PoPenerimaanRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(PO_TABLE)
    .select("po_id,no_po,status_persetujuan,tanggal_dikirim")
    .eq("po_id", poId)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as PoPenerimaanRecord | null;
}

export async function findPoDetails(
  poId: number,
): Promise<PoDetailPenerimaanRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(PO_DETAIL_TABLE)
    .select("detail_po_id,po_id,bahan_id,jumlah")
    .eq("po_id", poId)
    .order("detail_po_id", { ascending: true });

  throwIfError(error);

  return (data ?? []) as unknown as PoDetailPenerimaanRecord[];
}

/**
 * Mengambil seluruh detail penerimaan terdahulu untuk PO.
 * Dipakai untuk mencegah total penerimaan melampaui kuantitas PO.
 */
export async function findPreviousReceiptDetails(
  poId: number,
): Promise<DetailPenerimaanRecord[]> {
  const { data: headers, error: headerError } = await supabaseAdmin
    .from(HEADER_TABLE)
    .select("penerimaan_id")
    .eq("po_id", poId);

  throwIfError(headerError);

  const receiptIds = (headers ?? []).map(
    (item) => item.penerimaan_id as number,
  );

  if (receiptIds.length === 0) {
    return [];
  }

  const { data, error } = await supabaseAdmin
    .from(DETAIL_TABLE)
    .select(DETAIL_COLUMNS)
    .in("penerimaan_id", receiptIds);

  throwIfError(error);

  return (data ?? []) as unknown as DetailPenerimaanRecord[];
}

export async function findMaterials(
  materialIds: number[],
): Promise<BahanStokRecord[]> {
  if (materialIds.length === 0) {
    return [];
  }

  const { data, error } = await supabaseAdmin
    .from(MATERIAL_TABLE)
    .select("bahan_id,nama_bahan,stok_saat_ini")
    .in("bahan_id", materialIds);

  throwIfError(error);

  return (data ?? []) as unknown as BahanStokRecord[];
}

export async function createHeader(
  poId: number,
  actorId: number,
  tanggalPenerimaan: string,
  nomorSuratJalan: string | null,
  catatanSelisih: string | null,
): Promise<PenerimaanRecord> {
  const { data, error } = await supabaseAdmin
    .from(HEADER_TABLE)
    .insert({
      no_penerimaan: generateReceiptNumber(),
      po_id: poId,
      tanggal_penerimaan: tanggalPenerimaan,
      nomor_surat_jalan: nomorSuratJalan,
      diterima_oleh: actorId,
      status_qc: "Menunggu QC",
      qc_oleh: null,
      tanggal_qc: null,
      catatan_selisih: catatanSelisih,
    })
    .select(HEADER_COLUMNS)
    .single();

  throwIfError(error);

  return data as unknown as PenerimaanRecord;
}

export async function createDetails(
  details: DetailPenerimaanInsert[],
): Promise<void> {
  if (details.length === 0) {
    throw new Error("Penerimaan harus memiliki minimal satu detail");
  }

  const { error } = await supabaseAdmin
    .from(DETAIL_TABLE)
    .insert(details);

  throwIfError(error);
}

export async function deleteHeader(receiptId: number): Promise<void> {
  const { error } = await supabaseAdmin
    .from(HEADER_TABLE)
    .delete()
    .eq("penerimaan_id", receiptId);

  throwIfError(error);
}

export async function updateQcDetails(
  receiptId: number,
  details: Array<{
    detail_penerimaan_id: number;
    jumlah_lolos: string;
    jumlah_ditolak: string;
  }>,
): Promise<void> {
  for (const detail of details) {
    const { data, error } = await supabaseAdmin
      .from(DETAIL_TABLE)
      .update({
        jumlah_lolos: detail.jumlah_lolos,
        jumlah_ditolak: detail.jumlah_ditolak,
      })
      .eq("detail_penerimaan_id", detail.detail_penerimaan_id)
      .eq("penerimaan_id", receiptId)
      .is("jumlah_lolos", null)
      .is("jumlah_ditolak", null)
      .select("detail_penerimaan_id")
      .maybeSingle();

    throwIfError(error);

    if (!data) {
      throw new Error(
        `Detail penerimaan ${detail.detail_penerimaan_id} sudah diproses atau tidak ditemukan`,
      );
    }
  }
}

export async function updateQcHeader(
  receiptId: number,
  actorId: number,
  statusQc: string,
  catatanSelisih: string | null,
): Promise<PenerimaanRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(HEADER_TABLE)
    .update({
      status_qc: statusQc,
      qc_oleh: actorId,
      tanggal_qc: getJakartaDate(),
      catatan_selisih: catatanSelisih,
    })
    .eq("penerimaan_id", receiptId)
    .eq("status_qc", "Menunggu QC")
    .is("qc_oleh", null)
    .select(HEADER_COLUMNS)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as PenerimaanRecord | null;
}

/**
 * Compare-and-set stok.
 * Update hanya berhasil jika stok masih sama dengan nilai
 * yang dibaca sebelumnya.
 */
export async function compareAndSetStock(
  materialId: number,
  expectedStock: string,
  nextStock: string,
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from(MATERIAL_TABLE)
    .update({ stok_saat_ini: nextStock })
    .eq("bahan_id", materialId)
    .eq("stok_saat_ini", expectedStock)
    .select("bahan_id")
    .maybeSingle();

  throwIfError(error);

  return data !== null;
}

export async function findByPoId(poId: number): Promise<PenerimaanRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(HEADER_TABLE)
    .select(HEADER_COLUMNS)
    .eq("po_id", poId)
    .order("penerimaan_id", { ascending: true });

  throwIfError(error);

  return (data ?? []) as unknown as PenerimaanRecord[];
}

export function getTodayJakarta(): string {
  return getJakartaDate();
}