import { randomUUID } from "node:crypto";

import { supabaseAdmin } from "@/lib/supabase/admin";

import type {
  CreateRfqInput,
  EvaluateRfqInput,
  ListRfqOptions,
  RecordRfqOfferInput,
  RfqPemasokRecord,
  RfqPermintaanRecord,
  RfqRecord,
  RfqRequestDetailRecord,
  SelectRfqInput,
} from "./rfq.types";

const RFQ_TABLE = "rfq";
const REQUEST_TABLE = "permintaan_bahan";
const REQUEST_DETAIL_TABLE = "detail_permintaan_bahan";
const SUPPLIER_TABLE = "pemasok";

const RFQ_COLUMNS =
  "rfq_id,no_rfq,permintaan_id,pemasok_id,dibuat_oleh,tanggal_rfq,tanggal_penawaran,berlaku_sampai,nilai_penawaran,skor_evaluasi,status_pemilihan,dasar_pemilihan,status";

const SUPPLIER_COLUMNS =
  "pemasok_id,kode_pemasok,nama_pemasok,jenis_pemasok,status,status_kualifikasi,legalitas_berlaku_sampai,skor_kualitas,skor_pengiriman";

const REQUEST_COLUMNS =
  "permintaan_id,no_permintaan,status";

function throwIfError(error: unknown): void {
  if (error) {
    throw error;
  }
}

/**
 * Tanggal lokal Asia/Jakarta dalam format YYYY-MM-DD.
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
 * Nomor RFQ unik.
 * Constraint UNIQUE pada database tetap menjadi penjaga akhir.
 */
function generateRfqNumber(): string {
  const date = getJakartaDate().replace(/-/g, "");
  const suffix = randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();

  return `RFQ-${date}-${suffix}`;
}

/**
 * Mengambil daftar RFQ.
 * Data pemasok dan FPBB diambil terpisah agar tidak
 * bergantung pada inferensi relasi bertingkat Supabase.
 */
export async function findAll(options: ListRfqOptions) {
  let countQuery = supabaseAdmin
    .from(RFQ_TABLE)
    .select("rfq_id", { count: "exact", head: true });

  let dataQuery = supabaseAdmin
    .from(RFQ_TABLE)
    .select(RFQ_COLUMNS)
    .order("rfq_id", { ascending: false })
    .limit(options.limit + 1);

  if (options.permintaan_id !== undefined) {
    countQuery = countQuery.eq("permintaan_id", options.permintaan_id);
    dataQuery = dataQuery.eq("permintaan_id", options.permintaan_id);
  }

  if (options.pemasok_id !== undefined) {
    countQuery = countQuery.eq("pemasok_id", options.pemasok_id);
    dataQuery = dataQuery.eq("pemasok_id", options.pemasok_id);
  }

  if (options.status !== undefined) {
    countQuery = countQuery.eq("status", options.status);
    dataQuery = dataQuery.eq("status", options.status);
  }

  if (options.cursor !== undefined) {
    dataQuery = dataQuery.lt("rfq_id", options.cursor);
  }

  const [countResult, dataResult] = await Promise.all([
    countQuery,
    dataQuery,
  ]);

  throwIfError(countResult.error);
  throwIfError(dataResult.error);

  const rows = (dataResult.data ?? []) as unknown as RfqRecord[];

  const hasMore = rows.length > options.limit;
  const items = rows.slice(0, options.limit);

  if (items.length === 0) {
    return {
      items: [],
      total: countResult.count ?? 0,
      nextCursor: null,
    };
  }

  const supplierIds = [
    ...new Set(items.map((item) => item.pemasok_id)),
  ];

  const requestIds = [
    ...new Set(items.map((item) => item.permintaan_id)),
  ];

  const [suppliers, requests] = await Promise.all([
    findPemasokByIds(supplierIds),
    findPermintaanByIds(requestIds),
  ]);

  const supplierMap = new Map(
    suppliers.map((supplier) => [supplier.pemasok_id, supplier]),
  );

  const requestMap = new Map(
    requests.map((request) => [request.permintaan_id, request]),
  );

  const result = items.map((item) => ({
    ...item,
    pemasok: supplierMap.get(item.pemasok_id) ?? null,
    permintaan_bahan: requestMap.get(item.permintaan_id) ?? null,
  }));

  return {
    items: result,
    total: countResult.count ?? 0,
    nextCursor: hasMore
      ? items[items.length - 1]?.rfq_id ?? null
      : null,
  };
}

/**
 * Mengambil satu RFQ berdasarkan ID.
 */
export async function findById(id: number): Promise<RfqRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(RFQ_TABLE)
    .select(RFQ_COLUMNS)
    .eq("rfq_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as RfqRecord | null;
}

/**
 * Mengambil pemasok berdasarkan ID.
 */
export async function findPemasok(
  id: number,
): Promise<RfqPemasokRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(SUPPLIER_TABLE)
    .select(SUPPLIER_COLUMNS)
    .eq("pemasok_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as RfqPemasokRecord | null;
}

/**
 * Mengambil beberapa pemasok.
 */
export async function findPemasokByIds(
  ids: number[],
): Promise<RfqPemasokRecord[]> {
  if (ids.length === 0) {
    return [];
  }

  const { data, error } = await supabaseAdmin
    .from(SUPPLIER_TABLE)
    .select(SUPPLIER_COLUMNS)
    .in("pemasok_id", ids);

  throwIfError(error);

  return (data ?? []) as unknown as RfqPemasokRecord[];
}

/**
 * Mengambil FPBB berdasarkan ID.
 */
export async function findPermintaan(
  id: number,
): Promise<RfqPermintaanRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(REQUEST_TABLE)
    .select(REQUEST_COLUMNS)
    .eq("permintaan_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as RfqPermintaanRecord | null;
}

/**
 * Mengambil beberapa FPBB.
 */
export async function findPermintaanByIds(
  ids: number[],
): Promise<RfqPermintaanRecord[]> {
  if (ids.length === 0) {
    return [];
  }

  const { data, error } = await supabaseAdmin
    .from(REQUEST_TABLE)
    .select(REQUEST_COLUMNS)
    .in("permintaan_id", ids);

  throwIfError(error);

  return (data ?? []) as unknown as RfqPermintaanRecord[];
}

/**
 * Mengambil detail FPBB untuk memastikan ada jumlah
 * bahan yang memang perlu dibeli.
 */
export async function findRequestDetails(
  requestId: number,
): Promise<RfqRequestDetailRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(REQUEST_DETAIL_TABLE)
    .select(
      "detail_permintaan_id,permintaan_id,bahan_id,jumlah,jumlah_dibeli",
    )
    .eq("permintaan_id", requestId);

  throwIfError(error);

  return (data ?? []) as unknown as RfqRequestDetailRecord[];
}

/**
 * Memeriksa apakah pemasok sudah pernah dibuatkan RFQ
 * untuk FPBB yang sama.
 */
export async function findByRequestAndSupplier(
  requestId: number,
  supplierId: number,
): Promise<RfqRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(RFQ_TABLE)
    .select(RFQ_COLUMNS)
    .eq("permintaan_id", requestId)
    .eq("pemasok_id", supplierId)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as RfqRecord | null;
}

/**
 * Mengambil seluruh RFQ untuk satu FPBB.
 */
export async function findByPermintaan(
  requestId: number,
): Promise<RfqRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(RFQ_TABLE)
    .select(RFQ_COLUMNS)
    .eq("permintaan_id", requestId)
    .order("rfq_id", { ascending: true });

  throwIfError(error);

  return (data ?? []) as unknown as RfqRecord[];
}

/**
 * Membuat RFQ baru dengan status Draft.
 */
export async function create(
  input: CreateRfqInput,
  actorId: number,
): Promise<RfqRecord> {
  const { data, error } = await supabaseAdmin
    .from(RFQ_TABLE)
    .insert({
      no_rfq: generateRfqNumber(),
      permintaan_id: input.permintaan_id,
      pemasok_id: input.pemasok_id,
      dibuat_oleh: actorId,
      tanggal_rfq: input.tanggal_rfq ?? getJakartaDate(),
      tanggal_penawaran: null,
      berlaku_sampai: null,
      nilai_penawaran: null,
      skor_evaluasi: null,
      status_pemilihan: "Menunggu Pengiriman",
      dasar_pemilihan: null,
      status: "Draft",
    })
    .select(RFQ_COLUMNS)
    .single();

  throwIfError(error);

  return data as unknown as RfqRecord;
}

/**
 * Mengubah Draft menjadi Dikirim.
 * Update hanya berhasil jika status sebelumnya masih Draft.
 */
export async function markSent(
  id: number,
): Promise<RfqRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(RFQ_TABLE)
    .update({
      status: "Dikirim",
      status_pemilihan: "Menunggu Penawaran",
    })
    .eq("rfq_id", id)
    .eq("status", "Draft")
    .select(RFQ_COLUMNS)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as RfqRecord | null;
}

/**
 * Mencatat penawaran pemasok.
 * Hanya RFQ berstatus Dikirim yang dapat diperbarui.
 */
export async function receiveOffer(
  id: number,
  input: RecordRfqOfferInput,
): Promise<RfqRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(RFQ_TABLE)
    .update({
      tanggal_penawaran: input.tanggal_penawaran,
      berlaku_sampai: input.berlaku_sampai ?? null,
      nilai_penawaran: input.nilai_penawaran,
      status: "Penawaran Diterima",
      status_pemilihan: "Menunggu Evaluasi",
    })
    .eq("rfq_id", id)
    .eq("status", "Dikirim")
    .select(RFQ_COLUMNS)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as RfqRecord | null;
}

/**
 * Menyimpan hasil evaluasi.
 * Hanya RFQ yang sudah menerima penawaran yang dapat dievaluasi.
 */
export async function evaluate(
  id: number,
  input: EvaluateRfqInput,
): Promise<RfqRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(RFQ_TABLE)
    .update({
      skor_evaluasi: input.skor_evaluasi,
      dasar_pemilihan: input.dasar_pemilihan,
      status: "Dievaluasi",
      status_pemilihan: "Dalam Evaluasi",
    })
    .eq("rfq_id", id)
    .eq("status", "Penawaran Diterima")
    .select(RFQ_COLUMNS)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as RfqRecord | null;
}

/**
 * Menyimpan hasil pemilihan pemasok.
 */
export async function setSelection(
  id: number,
  selected: boolean,
  reason: string,
): Promise<RfqRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(RFQ_TABLE)
    .update({
      status: selected ? "Dipilih" : "Tidak Dipilih",
      status_pemilihan: selected ? "Terpilih" : "Tidak Terpilih",
      dasar_pemilihan: reason,
    })
    .eq("rfq_id", id)
    .eq("status", "Dievaluasi")
    .select(RFQ_COLUMNS)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as RfqRecord | null;
}