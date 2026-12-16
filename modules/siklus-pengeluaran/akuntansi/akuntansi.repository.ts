import { randomUUID } from "node:crypto";

import { supabaseAdmin } from "@/lib/supabase/admin";

import type {
  AkunRecord,
  BukuBesarInsert,
  BukuBesarRecord,
  BukuPembantuInsert,
  BukuPembantuRecord,
  CreateAkunInput,
  CreateGrupAkunInput,
  GrupAkunRecord,
  JurnalDetailInsert,
  JurnalDetailRecord,
  JurnalInsert,
  JurnalRecord,
  ListJurnalOptions,
} from "./akuntansi.types";

const GRUP_AKUN_TABLE = "grup_akun";
const AKUN_TABLE = "akun";
const JURNAL_TABLE = "jurnal";
const JURNAL_DETAIL_TABLE = "jurnal_detail";
const BUKU_PEMBANTU_TABLE = "buku_pembantu";
const BUKU_BESAR_TABLE = "buku_besar";

const GRUP_AKUN_COLUMNS =
  "grup_akun_id,grup_akun_kode,grup_akun_nama";

const AKUN_COLUMNS =
  "akun_id,akun_kode,akun_nama,grup_akun_id,saldo_normal";

const JURNAL_COLUMNS =
  "jurnal_id,no_jurnal,tanggal_jurnal,deskripsi,jenis_sumber,sumber_id,status,siklus,dibuat_oleh,diposting_oleh,tanggal_posting";

const JURNAL_DETAIL_COLUMNS =
  "jurnal_detail_id,jurnal_id,akun_id,debit,kredit";

const BUKU_PEMBANTU_COLUMNS =
  "pembantu_id,pemasok_id,utang_id,jurnal_id,debit,kredit,saldo";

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

export async function createGrupAkun(
  input: CreateGrupAkunInput,
): Promise<GrupAkunRecord> {
  const { data, error } = await supabaseAdmin
    .from(GRUP_AKUN_TABLE)
    .insert(input)
    .select(GRUP_AKUN_COLUMNS)
    .single();

  throwIfError(error);

  return data as unknown as GrupAkunRecord;
}

export async function findGrupAkunById(
  id: number,
): Promise<GrupAkunRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(GRUP_AKUN_TABLE)
    .select(GRUP_AKUN_COLUMNS)
    .eq("grup_akun_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as GrupAkunRecord | null;
}

export async function listGrupAkun(): Promise<GrupAkunRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(GRUP_AKUN_TABLE)
    .select(GRUP_AKUN_COLUMNS)
    .order("grup_akun_kode", { ascending: true });

  throwIfError(error);

  return (data ?? []) as unknown as GrupAkunRecord[];
}

export async function createAkun(
  input: CreateAkunInput,
): Promise<AkunRecord> {
  const { data, error } = await supabaseAdmin
    .from(AKUN_TABLE)
    .insert(input)
    .select(AKUN_COLUMNS)
    .single();

  throwIfError(error);

  return data as unknown as AkunRecord;
}

export async function findAkunById(
  id: number,
): Promise<AkunRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(AKUN_TABLE)
    .select(AKUN_COLUMNS)
    .eq("akun_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as AkunRecord | null;
}

export async function findAkunByKodes(
  kodes: string[],
): Promise<AkunRecord[]> {
  if (kodes.length === 0) {
    return [];
  }

  const { data, error } = await supabaseAdmin
    .from(AKUN_TABLE)
    .select(AKUN_COLUMNS)
    .in("akun_kode", kodes);

  throwIfError(error);

  return (data ?? []) as unknown as AkunRecord[];
}

export async function findAkunByIds(
  ids: number[],
): Promise<AkunRecord[]> {
  if (ids.length === 0) {
    return [];
  }

  const { data, error } = await supabaseAdmin
    .from(AKUN_TABLE)
    .select(AKUN_COLUMNS)
    .in("akun_id", ids);

  throwIfError(error);

  return (data ?? []) as unknown as AkunRecord[];
}

export async function listAkun(): Promise<AkunRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(AKUN_TABLE)
    .select(AKUN_COLUMNS)
    .order("akun_kode", { ascending: true });

  throwIfError(error);

  return (data ?? []) as unknown as AkunRecord[];
}

export async function findAllJurnal(
  options: ListJurnalOptions,
) {
  let countQuery = supabaseAdmin
    .from(JURNAL_TABLE)
    .select("jurnal_id", { count: "exact", head: true })
    .eq("siklus", "pengeluaran");

  let dataQuery = supabaseAdmin
    .from(JURNAL_TABLE)
    .select(JURNAL_COLUMNS)
    .eq("siklus", "pengeluaran")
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

  const [countResult, dataResult] = await Promise.all([
    countQuery,
    dataQuery,
  ]);

  throwIfError(countResult.error);
  throwIfError(dataResult.error);

  const rows = (dataResult.data ?? []) as unknown as JurnalRecord[];
  const hasMore = rows.length > options.limit;
  const items = rows.slice(0, options.limit);

  return {
    items,
    total: countResult.count ?? 0,
    nextCursor: hasMore
      ? items[items.length - 1]?.jurnal_id ?? null
      : null,
  };
}

export async function findJurnalById(
  id: number,
): Promise<JurnalRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(JURNAL_TABLE)
    .select(JURNAL_COLUMNS)
    .eq("jurnal_id", id)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as JurnalRecord | null;
}

export async function findJurnalBySource(
  jenisSumber: string,
  sumberId: number,
): Promise<JurnalRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(JURNAL_TABLE)
    .select(JURNAL_COLUMNS)
    .eq("jenis_sumber", jenisSumber)
    .eq("sumber_id", sumberId)
    .order("jurnal_id", { ascending: true })
    .limit(1)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as JurnalRecord | null;
}

export async function findJurnalDetails(
  jurnalId: number,
): Promise<JurnalDetailRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(JURNAL_DETAIL_TABLE)
    .select(JURNAL_DETAIL_COLUMNS)
    .eq("jurnal_id", jurnalId)
    .order("jurnal_detail_id", { ascending: true });

  throwIfError(error);

  return (data ?? []) as unknown as JurnalDetailRecord[];
}

export async function findJurnalDetailsByJurnalIds(
  jurnalIds: number[],
): Promise<JurnalDetailRecord[]> {
  if (jurnalIds.length === 0) {
    return [];
  }

  const { data, error } = await supabaseAdmin
    .from(JURNAL_DETAIL_TABLE)
    .select(JURNAL_DETAIL_COLUMNS)
    .in("jurnal_id", jurnalIds)
    .order("jurnal_detail_id", { ascending: true });

  throwIfError(error);

  return (data ?? []) as unknown as JurnalDetailRecord[];
}

export async function findBukuPembantuByJurnal(
  jurnalId: number,
): Promise<BukuPembantuRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(BUKU_PEMBANTU_TABLE)
    .select(BUKU_PEMBANTU_COLUMNS)
    .eq("jurnal_id", jurnalId)
    .order("pembantu_id", { ascending: true });

  throwIfError(error);

  return (data ?? []) as unknown as BukuPembantuRecord[];
}

export async function createJurnal(
  input: Omit<JurnalInsert, "no_jurnal">,
): Promise<JurnalRecord> {
  const { data, error } = await supabaseAdmin
    .from(JURNAL_TABLE)
    .insert({
      ...input,
      siklus: "pengeluaran",
      no_jurnal: generateJournalNumber(),
    })
    .select(JURNAL_COLUMNS)
    .single();

  throwIfError(error);

  return data as unknown as JurnalRecord;
}

export async function createJurnalDetails(
  rows: JurnalDetailInsert[],
): Promise<JurnalDetailRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(JURNAL_DETAIL_TABLE)
    .insert(rows)
    .select(JURNAL_DETAIL_COLUMNS);

  throwIfError(error);

  return (data ?? []) as unknown as JurnalDetailRecord[];
}

export async function createBukuPembantu(
  rows: BukuPembantuInsert[],
): Promise<BukuPembantuRecord[]> {
  if (rows.length === 0) {
    return [];
  }

  const { data, error } = await supabaseAdmin
    .from(BUKU_PEMBANTU_TABLE)
    .insert(rows)
    .select(BUKU_PEMBANTU_COLUMNS);

  throwIfError(error);

  return (data ?? []) as unknown as BukuPembantuRecord[];
}

export async function createBukuBesar(
  rows: BukuBesarInsert[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }

  const { error } = await supabaseAdmin
    .from(BUKU_BESAR_TABLE)
    .insert(rows);

  throwIfError(error);
}


export async function findBukuBesar(): Promise<BukuBesarRecord[]> {
  const { data, error } = await supabaseAdmin
    .from(BUKU_BESAR_TABLE)
    .select("*")
    .order("buku_besar_id", { ascending: true });

  throwIfError(error);

  return (data ?? []) as unknown as BukuBesarRecord[];
}


export async function markJurnalPosted(
  jurnalId: number,
  actorId: number,
  postingDate: string,
): Promise<JurnalRecord | null> {
  const { data, error } = await supabaseAdmin
    .from(JURNAL_TABLE)
    .update({
      status: "Diposting",
      diposting_oleh: actorId,
      tanggal_posting: postingDate,
    })
    .eq("jurnal_id", jurnalId)
    .eq("status", "Draft")
    .select(JURNAL_COLUMNS)
    .maybeSingle();

  throwIfError(error);

  return data as unknown as JurnalRecord | null;
}

export async function deleteJurnal(
  jurnalId: number,
): Promise<void> {
  const { error } = await supabaseAdmin
    .from(JURNAL_TABLE)
    .delete()
    .eq("jurnal_id", jurnalId);

  throwIfError(error);
}

export async function deleteBukuPembantu(
  jurnalId: number,
): Promise<void> {
  const { error } = await supabaseAdmin
    .from(BUKU_PEMBANTU_TABLE)
    .delete()
    .eq("jurnal_id", jurnalId);

  throwIfError(error);
}

export async function deleteBukuBesarByDetailIds(
  detailIds: number[],
): Promise<void> {
  if (detailIds.length === 0) {
    return;
  }

  const { error } = await supabaseAdmin
    .from(BUKU_BESAR_TABLE)
    .delete()
    .in("jurnal_detail_id", detailIds);

  throwIfError(error);
}