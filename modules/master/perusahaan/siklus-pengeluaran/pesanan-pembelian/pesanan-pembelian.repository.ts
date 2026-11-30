import { randomUUID } from "node:crypto";

import { supabaseAdmin } from "@/lib/supabase/admin";

import type {
  ApprovalLogInsert,
  ApprovalLogRecord,
  DetailPermintaanPoRecord,
  ListPoOptions,
  PermintaanPoRecord,
  PoDetailInsert,
  PoDetailRecord,
  PoHeaderInsert,
  PoRecord,
  RfqPoRecord,
} from "./pesanan-pembelian.types";

const PO_TABLE = "pesanan_pembelian";
const DETAIL_TABLE = "detail_po";
const APPROVAL_TABLE = "log_persetujuan";

const PO_COLUMNS =
  "po_id,no_po,permintaan_id,rfq_id,pemasok_id,dibuat_oleh,tanggal_po,tanggal_pengiriman,alamat_pengiriman,termin_pembayaran,subtotal,jumlah_pajak,jumlah_total,status_persetujuan,alasan_darurat,tanggal_dikirim";

const DETAIL_COLUMNS =
  "detail_po_id,po_id,bahan_id,jumlah,harga_satuan,total_baris";

const APPROVAL_COLUMNS =
  "persetujuan_id,po_id,jenis_dokumen,dokumen_id,penyetuju_id,tingkat_persetujuan,keputusan,alasan,tanggal_keputusan";

function throwIfError(error: unknown): void {
  if (error) {
    throw error;
  }
}

/**
 * Tanggal bisnis Asia/Jakarta.
 */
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

/**
 * Nomor PO dibuat server-side.
 * Constraint UNIQUE pada no_po tetap menjadi penjaga akhir.
 */
function generatePoNumber(): string {
  const date = getJakartaDate().replace(/-/g, "");
  const suffix = randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();

  return `PO-${date}-${suffix}`;
}

export async function findAll(options: ListPoOptions) {
  let countQuery = supabaseAdmin
    .from(PO_TABLE)
    .select("po_id", { count: "exact", head: true });

  let dataQuery = supabaseAdmin
    .from(PO_TABLE)
    .select(PO_COLUMNS)
    .order("po_id", { ascending: false })
    .limit(options.limit + 1);

  if (options.permintaan_id !== undefined) {
    countQuery = countQuery.eq("permintaan_id", options.permintaan_id);
    dataQuery = dataQuery.eq("permintaan_id", options.permintaan_id);
  }

  if (options.pemasok_id !== undefined) {
    countQuery = countQuery.eq("pemasok_id", options.pemasok_id);
    dataQuery = dataQuery.eq("pemasok_id", options.pemasok_id);
  }

  if (options.status_persetujuan !== undefined) {
    countQuery = countQuery.eq(
      "status_persetujuan",
      options.status_persetujuan,
    );
    dataQuery = dataQuery.eq(
      "status_persetujuan",
      options.status_persetujuan,
    );
  }

  if (options.cursor !== undefined) {
    dataQuery = dataQuery.lt("po_id", options.cursor);
  }

  const [countResult, dataResult] = await Promise.all([
    countQuery,
    dataQuery,
  ]);

  throwIfError(countResult.error);
  throwIfError(dataResult.error);

  const rows = (dataResult.data ?? []) as unknown as PoRecord[];
  const hasMore = rows.length > options.limit;
  const items = rows.slice(0, options.limit);

  return {
    items,
    total: countResult.count ?? 0,
    nextCursor: hasMore
      ? items[items.length - 1]?.po_id ?? null
      : null,
  };
}

export async function findById(id: number): Promise<PoRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(PO_TABLE)
    .select(PO_COLUMNS)
    .eq("po_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as PoRecord | null;
}

export async function findDetailsByPoId(
  poId: number,
): Promise<PoDetailRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(DETAIL_TABLE)
    .select(DETAIL_COLUMNS)
    .eq("po_id", poId)
    .order("detail_po_id", { ascending: true });

  throwIfError(error);

  return (data ?? []) as unknown as PoDetailRecord[];
}

export async function findApprovalLogs(
  poId: number,
): Promise<ApprovalLogRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(APPROVAL_TABLE)
    .select(APPROVAL_COLUMNS)
    .eq("po_id", poId)
    .order("persetujuan_id", { ascending: true });

  throwIfError(error);

  return (data ?? []) as unknown as ApprovalLogRecord[];
}

export async function findPermintaan(
  id: number,
): Promise<PermintaanPoRecord | null> {
  const { data, error } = await supabaseAdmin
    .from("permintaan_bahan")
    .select("permintaan_id,no_permintaan,status")
    .eq("permintaan_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as PermintaanPoRecord | null;
}

export async function findRequestDetails(
  requestId: number,
): Promise<DetailPermintaanPoRecord[]> {
  const { data, error } = await supabaseAdmin
    .from("detail_permintaan_bahan")
    .select(
      "detail_permintaan_id,permintaan_id,bahan_id,jumlah,jumlah_dibeli",
    )
    .eq("permintaan_id", requestId);

  throwIfError(error);

  return (data ?? []) as unknown as DetailPermintaanPoRecord[];
}

export async function findRfq(id: number): Promise<RfqPoRecord | null> {
  const { data, error } = await supabaseAdmin
    .from("rfq")
    .select(
      "rfq_id,no_rfq,permintaan_id,pemasok_id,berlaku_sampai,status_pemilihan,status",
    )
    .eq("rfq_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as RfqPoRecord | null;
}

export async function findExistingPoByRfq(
  rfqId: number,
): Promise<PoRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(PO_TABLE)
    .select(PO_COLUMNS)
    .eq("rfq_id", rfqId)
    .limit(1)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as PoRecord | null;
}

export async function createHeader(
  input: PoHeaderInsert,
): Promise<PoRecord> {
  const { data, error } = await supabaseAdmin
    .from(PO_TABLE)
    .insert({
      ...input,
      no_po: generatePoNumber(),
    })
    .select(PO_COLUMNS)
    .single();

  throwIfError(error);

  return data as unknown as PoRecord;
}

export async function createDetails(
  details: PoDetailInsert[],
): Promise<void> {
  if (details.length === 0) {
    throw new Error("PO harus memiliki minimal satu detail");
  }

  const { error } = await supabaseAdmin
    .from(DETAIL_TABLE)
    .insert(details);

  throwIfError(error);
}

/**
 * Menghapus header ketika penyimpanan detail gagal.
 * FK detail_po menggunakan ON DELETE CASCADE.
 */
export async function deleteHeader(poId: number): Promise<void> {
  const { error } = await supabaseAdmin
    .from(PO_TABLE)
    .delete()
    .eq("po_id", poId);

  throwIfError(error);
}

export async function findApprovalState(
  poId: number,
): Promise<Pick<
  PoRecord,
  "po_id" | "dibuat_oleh" | "status_persetujuan"
> | null> {
  const { data, error } = await supabaseAdmin
    .from(PO_TABLE)
    .select("po_id,dibuat_oleh,status_persetujuan")
    .eq("po_id", poId)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as Pick<
    PoRecord,
    "po_id" | "dibuat_oleh" | "status_persetujuan"
  > | null;
}

export async function insertApprovalLog(
  input: ApprovalLogInsert,
): Promise<ApprovalLogRecord> {
  const { data, error } = await supabaseAdmin
    .from(APPROVAL_TABLE)
    .insert(input)
    .select(APPROVAL_COLUMNS)
    .single();

  throwIfError(error);

  return data as unknown as ApprovalLogRecord;
}

export async function deleteApprovalLog(
  approvalId: number,
): Promise<void> {
  const { error } = await supabaseAdmin
    .from(APPROVAL_TABLE)
    .delete()
    .eq("persetujuan_id", approvalId);

  throwIfError(error);
}

/**
 * Perubahan status bersyarat untuk menghindari
 * persetujuan ganda pada PO yang sama.
 */
export async function updateApprovalStatus(
  poId: number,
  currentStatus: string,
  nextStatus: string,
): Promise<PoRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(PO_TABLE)
    .update({
      status_persetujuan: nextStatus,
    })
    .eq("po_id", poId)
    .eq("status_persetujuan", currentStatus)
    .select(PO_COLUMNS)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as PoRecord | null;
}

/**
 * Mencatat pengiriman PO hanya jika sudah disetujui
 * dan belum pernah dicatat dikirim.
 */
export async function markAsSent(
  poId: number,
  sentDate: string,
): Promise<PoRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(PO_TABLE)
    .update({
      tanggal_dikirim: sentDate,
    })
    .eq("po_id", poId)
    .eq("status_persetujuan", "Disetujui")
    .is("tanggal_dikirim", null)
    .select(PO_COLUMNS)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as PoRecord | null;
}