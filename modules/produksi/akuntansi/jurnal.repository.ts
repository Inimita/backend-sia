import { randomUUID } from "node:crypto";

import { supabaseAdmin } from "@/lib/supabase/admin";

import type {
  JenisSumberJurnalProduksi,
  JurnalProduksiBukuBesarInsert,
  JurnalProduksiDetailInsert,
  JurnalProduksiDetailRecord,
  JurnalProduksiListOptions,
  JurnalProduksiRecord,
} from "./jurnal.types";

const JURNAL_TABLE = "jurnal";
const JURNAL_DETAIL_TABLE = "jurnal_detail";
const AKUN_TABLE = "akun";
const BUKU_BESAR_TABLE = "buku_besar";

const JENIS_SUMBER_PRODUKSI: JenisSumberJurnalProduksi[] = [
  "PRODUKSI_PEMAKAIAN_BAHAN",
  "PRODUKSI_TKL",
  "PRODUKSI_BOP",
  "PRODUKSI_PENYELESAIAN",
  "PRODUKSI_KERUGIAN_ABNORMAL",
];

const JURNAL_COLUMNS =
  "jurnal_id,no_jurnal,tanggal_jurnal,deskripsi,jenis_sumber,sumber_id,status,dibuat_oleh,diposting_oleh,tanggal_posting";

const JURNAL_DETAIL_COLUMNS = "jurnal_detail_id,jurnal_id,akun_id,debit,kredit";

function throwIfError(error: unknown): void {
  if (error) {
    throw error;
  }
}

function getDateJakarta(): string {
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

function generateJournalNumber(): string {
  const date = getDateJakarta().replaceAll("-", "");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();

  return `JRN-${date}-${suffix}`;
}

export async function findAllJurnalProduksi(
  options: JurnalProduksiListOptions,
) {
  let countQuery = supabaseAdmin
    .from(JURNAL_TABLE)
    .select("jurnal_id", { count: "exact", head: true })
    .in("jenis_sumber", JENIS_SUMBER_PRODUKSI);

  let dataQuery = supabaseAdmin
    .from(JURNAL_TABLE)
    .select(JURNAL_COLUMNS)
    .in("jenis_sumber", JENIS_SUMBER_PRODUKSI)
    .order("jurnal_id", { ascending: false })
    .limit(options.limit + 1);

  if (options.status !== undefined) {
    countQuery = countQuery.eq("status", options.status);
    dataQuery = dataQuery.eq("status", options.status);
  }

  if (options.tanggal_mulai !== undefined) {
    countQuery = countQuery.gte("tanggal_jurnal", options.tanggal_mulai);
    dataQuery = dataQuery.gte("tanggal_jurnal", options.tanggal_mulai);
  }

  if (options.tanggal_akhir !== undefined) {
    countQuery = countQuery.lte("tanggal_jurnal", options.tanggal_akhir);
    dataQuery = dataQuery.lte("tanggal_jurnal", options.tanggal_akhir);
  }

  if (options.cursor !== undefined) {
    dataQuery = dataQuery.lt("jurnal_id", options.cursor);
  }

  const [countResult, dataResult] = await Promise.all([countQuery, dataQuery]);

  throwIfError(countResult.error);
  throwIfError(dataResult.error);

  const rows = (dataResult.data ?? []) as unknown as JurnalProduksiRecord[];
  const hasMore = rows.length > options.limit;
  const items = rows.slice(0, options.limit);

  return {
    items,
    total: countResult.count ?? 0,
    nextCursor: hasMore ? (items[items.length - 1]?.jurnal_id ?? null) : null,
  };
}

export async function findJurnalProduksiDetailTotals(journalIds: number[]) {
  if (journalIds.length === 0) return [];

  const { data, error } = await supabaseAdmin
    .from(JURNAL_DETAIL_TABLE)
    .select("jurnal_id,debit")
    .in("jurnal_id", journalIds);

  throwIfError(error);
  return data ?? [];
}

export async function findJurnalProduksiById(
  id: number,
): Promise<JurnalProduksiRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(JURNAL_TABLE)
    .select(JURNAL_COLUMNS)
    .eq("jurnal_id", id)
    .in("jenis_sumber", JENIS_SUMBER_PRODUKSI)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as JurnalProduksiRecord | null;
}

export async function findJurnalProduksiDetails(
  jurnalId: number,
): Promise<JurnalProduksiDetailRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(JURNAL_DETAIL_TABLE)
    .select(JURNAL_DETAIL_COLUMNS)
    .eq("jurnal_id", jurnalId)
    .order("jurnal_detail_id", { ascending: true });

  throwIfError(error);

  return (data ?? []) as unknown as JurnalProduksiDetailRecord[];
}

export async function findAkunProduksiByIds(ids: number[]) {
  if (ids.length === 0) {
    return [];
  }

  const { data, error } = await supabaseAdmin
    .from(AKUN_TABLE)
    .select("akun_id,akun_kode,akun_nama,grup_akun_id,saldo_normal")
    .in("akun_id", ids);

  throwIfError(error);

  return data ?? [];
}

export async function findAllAkunProduksi() {
  const { data, error } = await supabaseAdmin
    .from(AKUN_TABLE)
    .select("akun_id,akun_kode,akun_nama")
    .order("akun_kode", { ascending: true });

  throwIfError(error);
  return data ?? [];
}

export async function findProductionJournalMappings() {
  const { data, error } = await supabaseAdmin
    .from("production_journal_account_mapping")
    .select("jenis_sumber,akun_debit_id,akun_kredit_id,updated_at")
    .order("jenis_sumber", { ascending: true });

  throwIfError(error);
  return data ?? [];
}

export async function upsertProductionJournalMappings(
  rows: Array<{
    jenis_sumber: JenisSumberJurnalProduksi;
    akun_debit_id: number | null;
    akun_kredit_id: number | null;
    updated_by: number;
  }>,
) {
  const { data, error } = await supabaseAdmin
    .from("production_journal_account_mapping")
    .upsert(
      rows.map((row) => ({ ...row, updated_at: new Date().toISOString() })),
      { onConflict: "jenis_sumber" },
    )
    .select("jenis_sumber,akun_debit_id,akun_kredit_id,updated_at");

  throwIfError(error);
  return data ?? [];
}

export async function findProductionJournalMapping(
  source: JenisSumberJurnalProduksi,
) {
  const { data, error } = await supabaseAdmin
    .from("production_journal_account_mapping")
    .select("jenis_sumber,akun_debit_id,akun_kredit_id")
    .eq("jenis_sumber", source)
    .maybeSingle();

  throwIfError(error);
  return data;
}

export async function findJurnalProduksiBySource(
  source: JenisSumberJurnalProduksi,
  sourceId: number,
) {
  const { data, error } = await supabaseAdmin
    .from(JURNAL_TABLE)
    .select(JURNAL_COLUMNS)
    .eq("jenis_sumber", source)
    .eq("sumber_id", sourceId)
    .order("jurnal_id", { ascending: false })
    .limit(1)
    .maybeSingle();

  throwIfError(error);
  return data as unknown as JurnalProduksiRecord | null;
}

export async function createJurnalProduksi(input: {
  tanggal_jurnal: string;
  deskripsi: string;
  jenis_sumber: JenisSumberJurnalProduksi;
  sumber_id: number;
  dibuat_oleh: number;
}): Promise<JurnalProduksiRecord> {
  const { data, error } = await supabaseAdmin
    .from(JURNAL_TABLE)
    .insert({
      ...input,
      siklus: "produksi",
      no_jurnal: generateJournalNumber(),
      status: "Draft",
      diposting_oleh: null,
      tanggal_posting: null,
    })
    .select(JURNAL_COLUMNS)
    .single();

  throwIfError(error);

  return data as unknown as JurnalProduksiRecord;
}

export async function createJurnalProduksiDetails(
  rows: JurnalProduksiDetailInsert[],
): Promise<JurnalProduksiDetailRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(JURNAL_DETAIL_TABLE)
    .insert(rows)
    .select(JURNAL_DETAIL_COLUMNS);

  throwIfError(error);

  return (data ?? []) as unknown as JurnalProduksiDetailRecord[];
}

export async function deleteJurnalProduksi(jurnalId: number): Promise<void> {
  const { error } = await supabaseAdmin
    .from(JURNAL_TABLE)
    .delete()
    .eq("jurnal_id", jurnalId)
    .in("jenis_sumber", JENIS_SUMBER_PRODUKSI)
    .eq("status", "Draft");

  throwIfError(error);
}

export async function updateJurnalProduksiDraft(
  jurnalId: number,
  input: {
    tanggal_jurnal: string;
    deskripsi: string;
    jenis_sumber: JenisSumberJurnalProduksi;
    sumber_id: number;
  },
): Promise<JurnalProduksiRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(JURNAL_TABLE)
    .update(input)
    .eq("jurnal_id", jurnalId)
    .in("jenis_sumber", JENIS_SUMBER_PRODUKSI)
    .eq("status", "Draft")
    .select(JURNAL_COLUMNS)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as JurnalProduksiRecord | null;
}

export async function replaceJurnalProduksiDetails(
  jurnalId: number,
  rows: JurnalProduksiDetailInsert[],
): Promise<JurnalProduksiDetailRecord[]> {
  const { error: deleteError } = await supabaseAdmin
    .from(JURNAL_DETAIL_TABLE)
    .delete()
    .eq("jurnal_id", jurnalId);

  throwIfError(deleteError);

  if (rows.length === 0) {
    return [];
  }

  const { data, error: insertError } = await supabaseAdmin
    .from(JURNAL_DETAIL_TABLE)
    .insert(rows)
    .select(JURNAL_DETAIL_COLUMNS);

  throwIfError(insertError);

  return (data ?? []) as unknown as JurnalProduksiDetailRecord[];
}

export async function markJurnalProduksiPosted(
  jurnalId: number,
  actorId: number,
  postingDate: string,
): Promise<JurnalProduksiRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(JURNAL_TABLE)
    .update({
      status: "Diposting",
      diposting_oleh: actorId,
      tanggal_posting: postingDate,
    })
    .eq("jurnal_id", jurnalId)
    .in("jenis_sumber", JENIS_SUMBER_PRODUKSI)
    .eq("status", "Draft")
    .select(JURNAL_COLUMNS)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as JurnalProduksiRecord | null;
}

export type { JurnalProduksiBukuBesarInsert };
