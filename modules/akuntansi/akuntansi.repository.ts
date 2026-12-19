import { supabaseAdmin } from "@/lib/supabase/admin";
import type {
  AkunRow,
  BukuBesarRow,
  JurnalDetailRow,
  JurnalRow,
  SiklusJurnal,
} from "./akuntansi.types";

const AKUN_COLUMNS = "akun_id,akun_kode,akun_nama,grup_akun_id,saldo_normal";
const JURNAL_COLUMNS =
  "jurnal_id,no_jurnal,tanggal_jurnal,deskripsi,jenis_sumber,sumber_id,status,siklus,dibuat_oleh,diposting_oleh,tanggal_posting";
const DETAIL_COLUMNS = "jurnal_detail_id,jurnal_id,akun_id,debit,kredit";
const BUKU_BESAR_COLUMNS =
  "buku_besar_id,akun_id,jurnal_detail_id,periode,debit,kredit,saldo";

// Batas jumlah id per query `.in()` agar URL PostgREST tidak terlalu panjang.
const CHUNK_SIZE = 150;

function chunk<T>(items: T[]): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    result.push(items.slice(i, i + CHUNK_SIZE));
  }
  return result;
}

export async function listAkun(): Promise<AkunRow[]> {
  const { data, error } = await supabaseAdmin
    .from("akun")
    .select(AKUN_COLUMNS)
    .order("akun_kode", { ascending: true });

  if (error) throw error;
  return (data ?? []) as AkunRow[];
}

export async function listJurnalBySiklus(
  siklus: SiklusJurnal,
  options: { tanggal_mulai?: string; tanggal_akhir?: string } = {}
): Promise<JurnalRow[]> {
  let query = supabaseAdmin
    .from("jurnal")
    .select(JURNAL_COLUMNS)
    .eq("siklus", siklus)
    .order("tanggal_jurnal", { ascending: false })
    .order("jurnal_id", { ascending: false });

  if (options.tanggal_mulai) query = query.gte("tanggal_jurnal", options.tanggal_mulai);
  if (options.tanggal_akhir) query = query.lte("tanggal_jurnal", options.tanggal_akhir);

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as JurnalRow[];
}

export async function listAllJurnalRows() {
  const rows: JurnalRow[] = [];
  for (let start = 0; ; start += 250) {
    const { data, error } = await supabaseAdmin
      .from("jurnal")
      .select(JURNAL_COLUMNS)
      .order("tanggal_jurnal", { ascending: false })
      .order("jurnal_id", { ascending: false })
      .range(start, start + 249);

    if (error) throw error;
    rows.push(...((data ?? []) as JurnalRow[]));
    if (!data || data.length < 250) return rows;
  }
}

export async function listPayrollJournalRows() {
  const rows = [];
  for (let start = 0; ; start += 250) {
    const { data, error } = await supabaseAdmin
      .from("jurnal_penggajian")
      .select("id_jurnal,id_penggajian,akun_id,tgl_jurnal,debit,kredit,status_posting")
      .order("tgl_jurnal", { ascending: false })
      .order("id_jurnal", { ascending: false })
      .range(start, start + 249);

    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < 250) return rows;
  }
}

export async function findJurnalById(id: number): Promise<JurnalRow | null> {
  const { data, error } = await supabaseAdmin
    .from("jurnal")
    .select(JURNAL_COLUMNS)
    .eq("jurnal_id", id)
    .maybeSingle();

  if (error) throw error;
  return data as JurnalRow | null;
}

export async function findDetailsByJurnalIds(
  jurnalIds: number[]
): Promise<JurnalDetailRow[]> {
  const rows: JurnalDetailRow[] = [];
  for (const ids of chunk(jurnalIds)) {
    const { data, error } = await supabaseAdmin
      .from("jurnal_detail")
      .select(DETAIL_COLUMNS)
      .in("jurnal_id", ids)
      .order("jurnal_detail_id", { ascending: true });

    if (error) throw error;
    rows.push(...((data ?? []) as JurnalDetailRow[]));
  }
  return rows;
}

export async function findBukuBesarByDetailIds(
  detailIds: number[]
): Promise<BukuBesarRow[]> {
  const rows: BukuBesarRow[] = [];
  for (const ids of chunk(detailIds)) {
    const { data, error } = await supabaseAdmin
      .from("buku_besar")
      .select(BUKU_BESAR_COLUMNS)
      .in("jurnal_detail_id", ids);

    if (error) throw error;
    rows.push(...((data ?? []) as BukuBesarRow[]));
  }
  return rows;
}

export async function createJurnalAtomic(payload: {
  siklus: SiklusJurnal;
  tanggal_jurnal: string;
  deskripsi: string;
  dibuat_oleh: number;
  details: Array<{ akun_id: number; debit: string; kredit: string }>;
}): Promise<number> {
  const { data, error } = await supabaseAdmin.rpc("create_jurnal_atomic", {
    p_siklus: payload.siklus,
    p_tanggal_jurnal: payload.tanggal_jurnal,
    p_deskripsi: payload.deskripsi,
    p_jenis_sumber: "JURNAL_UMUM",
    p_sumber_id: null,
    p_dibuat_oleh: payload.dibuat_oleh,
    p_details: payload.details,
  });

  if (error) throw new Error(error.message);
  return Number(data);
}

export async function updateJurnalDraftAtomic(payload: {
  jurnal_id: number;
  actor_id: number;
  tanggal_jurnal: string;
  deskripsi: string;
  details: Array<{ akun_id: number; debit: string; kredit: string }>;
}) {
  const { error } = await supabaseAdmin.rpc("update_jurnal_draft_atomic", {
    p_jurnal_id: payload.jurnal_id,
    p_actor_id: payload.actor_id,
    p_tanggal_jurnal: payload.tanggal_jurnal,
    p_deskripsi: payload.deskripsi,
    p_details: payload.details,
  });

  if (error) throw new Error(error.message);
}

export async function postJurnalAtomic(payload: {
  jurnal_id: number;
  siklus: SiklusJurnal;
  actor_id: number;
}): Promise<void> {
  const { error } = await supabaseAdmin.rpc("post_jurnal_atomic", {
    p_jurnal_id: payload.jurnal_id,
    p_siklus: payload.siklus,
    p_actor_id: payload.actor_id,
  });

  if (error) throw new Error(error.message);
}

// ── PERIODE AKUNTANSI (migrasi 033) ───────────────────────

export interface PeriodeAkuntansiRow {
  id_periode: number;
  tahun: number;
  bulan: number;
  status: "TERBUKA" | "DITUTUP";
  closed_by: number | null;
  closed_at: string | null;
  closing_jurnal_id: number | null;
  catatan: string | null;
}

const PERIODE_COLUMNS =
  "id_periode,tahun,bulan,status,closed_by,closed_at,closing_jurnal_id,catatan";

export async function listPeriodeAkuntansi(): Promise<PeriodeAkuntansiRow[]> {
  const { data, error } = await supabaseAdmin
    .from("periode_akuntansi")
    .select(PERIODE_COLUMNS)
    .order("tahun", { ascending: false })
    .order("bulan", { ascending: false });
  if (error) throw error;
  return (data ?? []) as PeriodeAkuntansiRow[];
}

export async function findPeriodeAkuntansi(
  tahun: number,
  bulan: number,
): Promise<PeriodeAkuntansiRow | null> {
  const { data, error } = await supabaseAdmin
    .from("periode_akuntansi")
    .select(PERIODE_COLUMNS)
    .eq("tahun", tahun)
    .eq("bulan", bulan)
    .maybeSingle();
  if (error) throw error;
  return data as PeriodeAkuntansiRow | null;
}

export async function tutupPeriodeAtomic(payload: {
  tahun: number;
  bulan: number;
  actor_id: number;
  details: Array<{ akun_id: number; debit: string; kredit: string }>;
  catatan: string | null;
}): Promise<{ id_periode: number; closing_jurnal_id: number | null }> {
  const { data, error } = await supabaseAdmin.rpc("tutup_periode_akuntansi", {
    p_tahun: payload.tahun,
    p_bulan: payload.bulan,
    p_actor_id: payload.actor_id,
    p_details: payload.details,
    p_catatan: payload.catatan,
  });
  if (error) throw new Error(error.message);
  const row = (Array.isArray(data) ? data[0] : data) as
    | { id_periode: number; closing_jurnal_id: number | null }
    | undefined;
  if (!row) throw new Error("Tutup buku tidak mengembalikan hasil");
  return {
    id_periode: Number(row.id_periode),
    closing_jurnal_id: row.closing_jurnal_id === null ? null : Number(row.closing_jurnal_id),
  };
}

// ── REKONSILIASI BANK (migrasi 034) ───────────────────────
// Tabel milik modul akuntansi pusat; terpisah dari reconciliations milik Pendapatan.

export interface RekonsiliasiBankRow {
  id_rekonsiliasi: number;
  akun_id: number;
  periode_awal: string;
  periode_akhir: string;
  saldo_rekening_koran: number | string;
  saldo_buku_besar: number | string;
  selisih: number | string;
  status: "DRAFT" | "SESUAI" | "DISESUAIKAN";
  catatan: string | null;
  dibuat_oleh: number | null;
  disetujui_oleh: number | null;
  disetujui_at: string | null;
  created_at: string;
}

export interface RekonsiliasiBankItemRow {
  id_item: number;
  id_rekonsiliasi: number;
  tanggal: string;
  deskripsi: string;
  referensi_bank: string | null;
  nominal: number | string;
  arah: "MASUK" | "KELUAR";
  status_cocok: "COCOK" | "BELUM_COCOK" | "PERLU_PENYESUAIAN";
  jurnal_detail_id: number | null;
}

const REKON_COLUMNS =
  "id_rekonsiliasi,akun_id,periode_awal,periode_akhir,saldo_rekening_koran,saldo_buku_besar,selisih,status,catatan,dibuat_oleh,disetujui_oleh,disetujui_at,created_at";
const REKON_ITEM_COLUMNS =
  "id_item,id_rekonsiliasi,tanggal,deskripsi,referensi_bank,nominal,arah,status_cocok,jurnal_detail_id";

export async function listRekonsiliasiBank(): Promise<RekonsiliasiBankRow[]> {
  const { data, error } = await supabaseAdmin
    .from("rekonsiliasi_bank")
    .select(REKON_COLUMNS)
    .order("created_at", { ascending: false })
    .order("id_rekonsiliasi", { ascending: false });
  if (error) throw error;
  return (data ?? []) as RekonsiliasiBankRow[];
}

export async function findRekonsiliasiBank(id: number): Promise<RekonsiliasiBankRow | null> {
  const { data, error } = await supabaseAdmin
    .from("rekonsiliasi_bank")
    .select(REKON_COLUMNS)
    .eq("id_rekonsiliasi", id)
    .maybeSingle();
  if (error) throw error;
  return data as RekonsiliasiBankRow | null;
}

export async function listRekonsiliasiItems(
  idRekonsiliasi?: number,
): Promise<RekonsiliasiBankItemRow[]> {
  const rows: RekonsiliasiBankItemRow[] = [];
  for (let start = 0; ; start += 500) {
    let query = supabaseAdmin
      .from("rekonsiliasi_bank_item")
      .select(REKON_ITEM_COLUMNS)
      .order("tanggal", { ascending: true })
      .order("id_item", { ascending: true })
      .range(start, start + 499);
    if (idRekonsiliasi !== undefined) query = query.eq("id_rekonsiliasi", idRekonsiliasi);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...((data ?? []) as RekonsiliasiBankItemRow[]));
    if (!data || data.length < 500) return rows;
  }
}

export async function findRekonsiliasiItem(idItem: number): Promise<RekonsiliasiBankItemRow | null> {
  const { data, error } = await supabaseAdmin
    .from("rekonsiliasi_bank_item")
    .select(REKON_ITEM_COLUMNS)
    .eq("id_item", idItem)
    .maybeSingle();
  if (error) throw error;
  return data as RekonsiliasiBankItemRow | null;
}

export async function insertRekonsiliasiBank(row: {
  akun_id: number;
  periode_awal: string;
  periode_akhir: string;
  saldo_rekening_koran: string;
  saldo_buku_besar: string;
  selisih: string;
  catatan: string | null;
  dibuat_oleh: number;
}): Promise<number> {
  const { data, error } = await supabaseAdmin
    .from("rekonsiliasi_bank")
    .insert(row)
    .select("id_rekonsiliasi")
    .single();
  if (error) throw error;
  return Number(data.id_rekonsiliasi);
}

/** Hanya dipakai untuk membatalkan header yang itemnya gagal tersimpan (sesi belum pernah ada). */
export async function discardIncompleteRekonsiliasi(id: number) {
  const { error } = await supabaseAdmin
    .from("rekonsiliasi_bank")
    .delete()
    .eq("id_rekonsiliasi", id)
    .eq("status", "DRAFT");
  if (error) throw error;
}

export async function insertRekonsiliasiItems(
  items: Array<Omit<RekonsiliasiBankItemRow, "id_item" | "nominal"> & { nominal: string }>,
) {
  if (items.length === 0) return;
  const { error } = await supabaseAdmin.from("rekonsiliasi_bank_item").insert(items);
  if (error) throw error;
}

/** Mengembalikan false bila item tidak ditemukan. Status sesi diperiksa service. */
export async function updateRekonsiliasiItem(
  idItem: number,
  patch: Partial<Pick<RekonsiliasiBankItemRow, "jurnal_detail_id" | "status_cocok">>,
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("rekonsiliasi_bank_item")
    .update(patch)
    .eq("id_item", idItem)
    .select("id_item");
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

export async function updateRekonsiliasiHeader(
  id: number,
  patch: Partial<Omit<RekonsiliasiBankRow, "id_rekonsiliasi" | "created_at">>,
  options: { onlyIfDraft?: boolean } = {},
): Promise<boolean> {
  let query = supabaseAdmin.from("rekonsiliasi_bank").update(patch).eq("id_rekonsiliasi", id);
  if (options.onlyIfDraft) query = query.eq("status", "DRAFT");
  const { data, error } = await query.select("id_rekonsiliasi");
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

export async function catatPenyesuaianBankAtomic(payload: {
  id_item: number;
  actor_id: number;
  deskripsi: string | null;
}): Promise<{ jurnal_id: number; jurnal_detail_id: number }> {
  const { data, error } = await supabaseAdmin.rpc("catat_penyesuaian_bank", {
    p_id_item: payload.id_item,
    p_actor_id: payload.actor_id,
    p_deskripsi: payload.deskripsi,
  });
  if (error) throw new Error(error.message);
  const row = (Array.isArray(data) ? data[0] : data) as
    | { jurnal_id: number; jurnal_detail_id: number }
    | undefined;
  if (!row) throw new Error("Penyesuaian bank tidak mengembalikan hasil");
  return { jurnal_id: Number(row.jurnal_id), jurnal_detail_id: Number(row.jurnal_detail_id) };
}
