/**
 * Rekonsiliasi bank akun 1101 Kas/Bank terhadap rekening koran (migrasi 034).
 *
 * Terpisah dari rekonsiliasi milik modul Pendapatan (tabel reconciliations /
 * reconciliation_items / bank_statements); modul ini hanya memakai
 * rekonsiliasi_bank dan rekonsiliasi_bank_item.
 *
 * Uang dihitung dalam sen BigInt; tanggal dibandingkan sebagai string YYYY-MM-DD.
 */
import { z } from "zod";

import * as repository from "./akuntansi.repository";
import type { RekonsiliasiBankItemRow, RekonsiliasiBankRow } from "./akuntansi.repository";
import { loadPostedLedger, PENYESUAIAN_BANK, toCents, toRupiah } from "./laporan-keuangan.service";
import { writeAuditTrail } from "@/modules/siklus-pengeluaran/audit-trail/audit-trail.writer";

const KAS_BANK_KODE = "1101";
const MAX_SELISIH_HARI = 3;
const ZERO = BigInt(0);
const HUNDRED = BigInt(100);

export class RekonsiliasiBankError extends Error {
  constructor(
    public status: 404 | 409 | 422,
    message: string,
  ) {
    super(message);
  }
}

function centsToDecimalString(cents: bigint): string {
  const abs = cents < ZERO ? -cents : cents;
  return `${cents < ZERO ? "-" : ""}${(abs / HUNDRED).toString()}.${String(abs % HUNDRED).padStart(2, "0")}`;
}

function formatRupiahCents(cents: bigint) {
  const abs = cents < ZERO ? -cents : cents;
  const integer = (abs / HUNDRED).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const decimal = abs % HUNDRED === ZERO ? "" : `,${String(abs % HUNDRED).padStart(2, "0")}`;
  return `${cents < ZERO ? "-" : ""}Rp${integer}${decimal}`;
}

/** Nomor hari dari string YYYY-MM-DD (tanpa zona waktu), untuk selisih hari. */
function dayNumber(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

const idSchema = z.coerce.number().int().positive().max(2147483647);

const nominalSchema = z
  .union([z.number().finite(), z.string().trim()])
  .transform((v) => String(v))
  .refine((t) => /^\d{1,16}(?:\.\d{1,2})?$/.test(t), {
    error: "Nominal harus angka dengan maksimal dua desimal",
  });

const saldoSchema = z
  .union([z.number().finite(), z.string().trim()])
  .transform((v) => String(v))
  .refine((t) => /^-?\d{1,16}(?:\.\d{1,2})?$/.test(t), {
    error: "Saldo rekening koran harus angka dengan maksimal dua desimal",
  });

const itemInputSchema = z.object({
  tanggal: z.iso.date({ error: "Tanggal mutasi wajib berformat YYYY-MM-DD" }),
  deskripsi: z.string().trim().min(1, { error: "Deskripsi mutasi wajib diisi" }).max(500),
  referensi_bank: z.string().trim().max(120).optional().nullable(),
  nominal: nominalSchema,
  arah: z.enum(["MASUK", "KELUAR"], { error: "Arah harus MASUK atau KELUAR" }),
});

export const createRekonsiliasiSchema = z
  .object({
    periode_awal: z.iso.date({ error: "Periode awal wajib berformat YYYY-MM-DD" }),
    periode_akhir: z.iso.date({ error: "Periode akhir wajib berformat YYYY-MM-DD" }),
    saldo_rekening_koran: saldoSchema,
    catatan: z.string().trim().max(500).optional().nullable(),
    items: z.array(itemInputSchema).max(2000).default([]),
  })
  .superRefine((value, ctx) => {
    if (value.periode_awal > value.periode_akhir) {
      ctx.addIssue({ code: "custom", message: "Periode awal tidak boleh setelah periode akhir", path: ["periode_awal"] });
    }
    value.items.forEach((item, index) => {
      if (item.tanggal < value.periode_awal || item.tanggal > value.periode_akhir) {
        ctx.addIssue({
          code: "custom",
          message: `Tanggal mutasi baris ${index + 1} di luar periode rekonsiliasi`,
          path: ["items", index, "tanggal"],
        });
      }
      if (toCents(item.nominal) <= ZERO) {
        ctx.addIssue({
          code: "custom",
          message: `Nominal mutasi baris ${index + 1} harus lebih dari 0`,
          path: ["items", index, "nominal"],
        });
      }
    });
  });

export const matchItemSchema = z
  .object({
    id_item: idSchema,
    jurnal_detail_id: idSchema.nullable(),
    status_cocok: z.enum(["BELUM_COCOK", "PERLU_PENYESUAIAN"]).optional(),
  })
  .strict();

export const adjustItemSchema = z
  .object({
    id_item: idSchema,
    deskripsi: z.string().trim().max(500).optional(),
  })
  .strict();

function parseOrThrow<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new RekonsiliasiBankError(422, parsed.error.issues[0]?.message ?? "Input tidak valid");
  }
  return parsed.data;
}

type LedgerMutation = {
  jurnal_detail_id: number;
  jurnal_id: number;
  no_jurnal: string | null;
  tanggal_jurnal: string;
  deskripsi: string | null;
  jenis_sumber: string | null;
  siklus: string;
  debitCents: bigint;
  kreditCents: bigint;
};

/** Mutasi & saldo akun 1101 dari jurnal Diposting. */
async function loadKasLedger() {
  const { akunRows, lines } = await loadPostedLedger();
  const kas = akunRows.find((a) => (a.akun_kode ?? "").trim() === KAS_BANK_KODE);
  if (!kas) throw new RekonsiliasiBankError(422, "Akun 1101 Kas/Bank tidak ditemukan");
  const mutations: LedgerMutation[] = lines
    .filter((l) => l.detail.akun_id === kas.akun_id)
    .map((l) => ({
      jurnal_detail_id: l.detail.jurnal_detail_id,
      jurnal_id: l.jurnal.jurnal_id,
      no_jurnal: l.jurnal.no_jurnal,
      tanggal_jurnal: String(l.jurnal.tanggal_jurnal).slice(0, 10),
      deskripsi: l.jurnal.deskripsi,
      jenis_sumber: l.jurnal.jenis_sumber,
      siklus: String(l.jurnal.siklus),
      debitCents: toCents(l.detail.debit),
      kreditCents: toCents(l.detail.kredit),
    }))
    .sort((a, b) =>
      a.tanggal_jurnal === b.tanggal_jurnal
        ? a.jurnal_detail_id - b.jurnal_detail_id
        : a.tanggal_jurnal.localeCompare(b.tanggal_jurnal),
    );
  return { kasAkunId: kas.akun_id, mutations };
}

function saldoSampai(mutations: LedgerMutation[], periodeAkhir: string) {
  let saldo = ZERO;
  for (const m of mutations) {
    if (m.tanggal_jurnal <= periodeAkhir) saldo += m.debitCents - m.kreditCents;
  }
  return saldo;
}

function mapItem(item: RekonsiliasiBankItemRow) {
  return {
    ...item,
    tanggal: String(item.tanggal).slice(0, 10),
    nominal: toRupiah(toCents(item.nominal)),
  };
}

function mapHeader(
  row: RekonsiliasiBankRow,
  items: RekonsiliasiBankItemRow[],
  refreshed?: { saldoBukuBesar: bigint },
) {
  const saldoRk = toCents(row.saldo_rekening_koran);
  const saldoBb = refreshed ? refreshed.saldoBukuBesar : toCents(row.saldo_buku_besar);
  const cocok = items.filter((i) => i.status_cocok === "COCOK").length;
  return {
    id_rekonsiliasi: row.id_rekonsiliasi,
    akun_id: row.akun_id,
    periode_awal: String(row.periode_awal).slice(0, 10),
    periode_akhir: String(row.periode_akhir).slice(0, 10),
    saldo_rekening_koran: toRupiah(saldoRk),
    saldo_buku_besar: toRupiah(saldoBb),
    selisih: toRupiah(refreshed ? saldoRk - saldoBb : toCents(row.selisih)),
    status: row.status,
    catatan: row.catatan,
    jumlah_item: items.length,
    jumlah_cocok: cocok,
    jumlah_belum_cocok: items.filter((i) => i.status_cocok === "BELUM_COCOK").length,
    jumlah_perlu_penyesuaian: items.filter((i) => i.status_cocok === "PERLU_PENYESUAIAN").length,
    dibuat_oleh: row.dibuat_oleh,
    disetujui_oleh: row.disetujui_oleh,
    disetujui_at: row.disetujui_at,
    created_at: row.created_at,
  };
}

async function requireSession(id: number) {
  const session = await repository.findRekonsiliasiBank(id);
  if (!session) throw new RekonsiliasiBankError(404, "Sesi rekonsiliasi tidak ditemukan");
  return session;
}

function requireDraft(session: RekonsiliasiBankRow) {
  if (session.status !== "DRAFT") {
    throw new RekonsiliasiBankError(409, "Sesi rekonsiliasi sudah difinalisasi dan tidak dapat diubah.");
  }
}

function isUniqueViolation(error: unknown) {
  return (error as { code?: string } | null)?.code === "23505";
}

// ── DAFTAR ────────────────────────────────────────────────

export async function listBankReconciliations() {
  const [sessions, items] = await Promise.all([
    repository.listRekonsiliasiBank(),
    repository.listRekonsiliasiItems(),
  ]);
  const bySession = new Map<number, RekonsiliasiBankItemRow[]>();
  for (const item of items) {
    const list = bySession.get(item.id_rekonsiliasi) ?? [];
    list.push(item);
    bySession.set(item.id_rekonsiliasi, list);
  }
  return sessions.map((s) => mapHeader(s, bySession.get(s.id_rekonsiliasi) ?? []));
}

// ── DETAIL ────────────────────────────────────────────────

export async function getBankReconciliation(rawId: unknown) {
  const id = parseOrThrow(idSchema, rawId);
  const [session, items, allItems, { mutations }] = await Promise.all([
    requireSession(id),
    repository.listRekonsiliasiItems(id),
    repository.listRekonsiliasiItems(),
    loadKasLedger(),
  ]);
  const periodeAwal = String(session.periode_awal).slice(0, 10);
  const periodeAkhir = String(session.periode_akhir).slice(0, 10);
  const matchedBy = new Map(
    allItems
      .filter((i) => i.jurnal_detail_id !== null)
      .map((i) => [Number(i.jurnal_detail_id), i]),
  );

  const header =
    session.status === "DRAFT"
      ? mapHeader(session, items, { saldoBukuBesar: saldoSampai(mutations, periodeAkhir) })
      : mapHeader(session, items);

  // Baris tertaut dari sesi ini selalu ditampilkan, walau tanggal jurnalnya di luar periode.
  const ownDetailIds = new Set(
    items.filter((i) => i.jurnal_detail_id !== null).map((i) => Number(i.jurnal_detail_id)),
  );
  const ledgerMutations = mutations
    .filter(
      (m) =>
        (m.tanggal_jurnal >= periodeAwal && m.tanggal_jurnal <= periodeAkhir) ||
        ownDetailIds.has(m.jurnal_detail_id),
    )
    .map((m) => {
      const matched = matchedBy.get(m.jurnal_detail_id);
      return {
        jurnal_detail_id: m.jurnal_detail_id,
        jurnal_id: m.jurnal_id,
        no_jurnal: m.no_jurnal,
        tanggal_jurnal: m.tanggal_jurnal,
        deskripsi: m.deskripsi,
        jenis_sumber: m.jenis_sumber,
        siklus: m.siklus,
        debit: toRupiah(m.debitCents),
        kredit: toRupiah(m.kreditCents),
        matched_item_id: matched?.id_item ?? null,
        matched_rekonsiliasi_id: matched?.id_rekonsiliasi ?? null,
      };
    });

  return { ...header, items: items.map(mapItem), ledgerMutations };
}

// ── BUAT SESI + AUTO-MATCH ────────────────────────────────

export async function createBankReconciliation(rawInput: unknown, actorId: number) {
  const input = parseOrThrow(createRekonsiliasiSchema, rawInput);
  const [{ kasAkunId, mutations }, existingItems] = await Promise.all([
    loadKasLedger(),
    repository.listRekonsiliasiItems(),
  ]);
  const used = new Set(
    existingItems.filter((i) => i.jurnal_detail_id !== null).map((i) => Number(i.jurnal_detail_id)),
  );

  const saldoRk = toCents(input.saldo_rekening_koran);
  const saldoBb = saldoSampai(mutations, input.periode_akhir);
  const candidates = mutations.filter(
    (m) =>
      m.tanggal_jurnal >= input.periode_awal &&
      m.tanggal_jurnal <= input.periode_akhir &&
      !used.has(m.jurnal_detail_id),
  );

  // Auto-match 1-to-1: arah & nominal sama, selisih tanggal <= 3 hari, terdekat dulu.
  const ordered = input.items
    .map((item, index) => ({ item, index, cents: toCents(item.nominal) }))
    .sort((a, b) => a.item.tanggal.localeCompare(b.item.tanggal) || a.index - b.index);
  const matchByIndex = new Map<number, number>();
  for (const { item, index, cents } of ordered) {
    const day = dayNumber(item.tanggal);
    let best: { id: number; diff: number } | null = null;
    for (const m of candidates) {
      if (used.has(m.jurnal_detail_id)) continue;
      const amount = item.arah === "MASUK" ? m.debitCents : m.kreditCents;
      if (amount !== cents) continue;
      const diff = Math.abs(dayNumber(m.tanggal_jurnal) - day);
      if (diff > MAX_SELISIH_HARI) continue;
      if (!best || diff < best.diff || (diff === best.diff && m.jurnal_detail_id < best.id)) {
        best = { id: m.jurnal_detail_id, diff };
      }
    }
    if (best) {
      used.add(best.id);
      matchByIndex.set(index, best.id);
    }
  }

  const idRekonsiliasi = await repository.insertRekonsiliasiBank({
    akun_id: kasAkunId,
    periode_awal: input.periode_awal,
    periode_akhir: input.periode_akhir,
    saldo_rekening_koran: centsToDecimalString(saldoRk),
    saldo_buku_besar: centsToDecimalString(saldoBb),
    selisih: centsToDecimalString(saldoRk - saldoBb),
    catatan: input.catatan ?? null,
    dibuat_oleh: actorId,
  });

  const buildRows = (withMatches: boolean) =>
    input.items.map((item, index) => {
      const jurnalDetailId = withMatches ? (matchByIndex.get(index) ?? null) : null;
      return {
        id_rekonsiliasi: idRekonsiliasi,
        tanggal: item.tanggal,
        deskripsi: item.deskripsi,
        referensi_bank: item.referensi_bank ?? null,
        nominal: centsToDecimalString(toCents(item.nominal)),
        arah: item.arah,
        status_cocok: jurnalDetailId ? ("COCOK" as const) : ("BELUM_COCOK" as const),
        jurnal_detail_id: jurnalDetailId,
      };
    });

  try {
    try {
      await repository.insertRekonsiliasiItems(buildRows(true));
    } catch (error) {
      // Baris jurnal baru saja dipakai sesi lain: simpan tanpa auto-match.
      if (!isUniqueViolation(error)) throw error;
      await repository.insertRekonsiliasiItems(buildRows(false));
    }
  } catch (error) {
    // Header tanpa item tidak pernah dipakai siapa pun: dibatalkan agar tidak tersisa sesi kosong.
    await repository.discardIncompleteRekonsiliasi(idRekonsiliasi).catch(() => undefined);
    throw error;
  }

  const detail = await getBankReconciliation(idRekonsiliasi);
  await writeAuditTrail({
    nama_tabel: "rekonsiliasi_bank",
    rekaman_id: idRekonsiliasi,
    aksi: "CREATE",
    actorId,
    nilai_baru: {
      periode_awal: detail.periode_awal,
      periode_akhir: detail.periode_akhir,
      saldo_rekening_koran: detail.saldo_rekening_koran,
      saldo_buku_besar: detail.saldo_buku_besar,
      selisih: detail.selisih,
      jumlah_item: detail.jumlah_item,
      jumlah_cocok_otomatis: detail.jumlah_cocok,
    },
    alasan: "Membuat sesi rekonsiliasi bank",
  });
  return detail;
}

// ── COCOKKAN / LEPAS ──────────────────────────────────────

export async function matchBankReconciliationItem(rawId: unknown, rawInput: unknown, actorId: number) {
  const id = parseOrThrow(idSchema, rawId);
  const input = parseOrThrow(matchItemSchema, rawInput);
  const session = await requireSession(id);
  requireDraft(session);

  const item = await repository.findRekonsiliasiItem(input.id_item);
  if (!item || item.id_rekonsiliasi !== id) {
    throw new RekonsiliasiBankError(404, "Item rekening koran tidak ditemukan pada sesi ini");
  }

  let patch: Parameters<typeof repository.updateRekonsiliasiItem>[1];
  if (input.jurnal_detail_id !== null) {
    const { mutations } = await loadKasLedger();
    const line = mutations.find((m) => m.jurnal_detail_id === input.jurnal_detail_id);
    if (!line) {
      throw new RekonsiliasiBankError(
        422,
        "Baris jurnal harus milik akun 1101 Kas/Bank dan jurnalnya sudah Diposting.",
      );
    }
    const amount = item.arah === "MASUK" ? line.debitCents : line.kreditCents;
    if (amount !== toCents(item.nominal)) {
      throw new RekonsiliasiBankError(
        422,
        `Arah dan nominal baris jurnal tidak sama dengan mutasi bank (${item.arah} ${formatRupiahCents(toCents(item.nominal))}).`,
      );
    }
    patch = { jurnal_detail_id: input.jurnal_detail_id, status_cocok: "COCOK" };
  } else {
    patch = { jurnal_detail_id: null, status_cocok: input.status_cocok ?? "BELUM_COCOK" };
  }

  try {
    await repository.updateRekonsiliasiItem(item.id_item, patch);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new RekonsiliasiBankError(409, "Baris jurnal ini sudah dicocokkan dengan mutasi bank lain.");
    }
    throw error;
  }

  await writeAuditTrail({
    nama_tabel: "rekonsiliasi_bank_item",
    rekaman_id: item.id_item,
    aksi: input.jurnal_detail_id !== null ? "MATCH" : "UNMATCH",
    actorId,
    nilai_lama: { jurnal_detail_id: item.jurnal_detail_id, status_cocok: item.status_cocok },
    nilai_baru: patch,
    alasan: "Pencocokan rekonsiliasi bank",
  });
  return getBankReconciliation(id);
}

// ── PENYESUAIAN BANK ──────────────────────────────────────

export async function adjustBankReconciliationItem(rawId: unknown, rawInput: unknown, actorId: number) {
  const id = parseOrThrow(idSchema, rawId);
  const input = parseOrThrow(adjustItemSchema, rawInput);
  const session = await requireSession(id);
  requireDraft(session);

  const item = await repository.findRekonsiliasiItem(input.id_item);
  if (!item || item.id_rekonsiliasi !== id) {
    throw new RekonsiliasiBankError(404, "Item rekening koran tidak ditemukan pada sesi ini");
  }
  if (item.status_cocok === "COCOK" || item.jurnal_detail_id !== null) {
    throw new RekonsiliasiBankError(409, "Item ini sudah dicocokkan atau sudah memiliki jurnal penyesuaian.");
  }

  const periode = String(item.tanggal).slice(0, 7);
  const [tahun, bulan] = periode.split("-").map(Number);
  const periodeRow = await repository.findPeriodeAkuntansi(tahun, bulan);
  if (periodeRow?.status === "DITUTUP") {
    throw new RekonsiliasiBankError(409, `Periode akuntansi ${periode} sudah ditutup.`);
  }

  let result;
  try {
    result = await repository.catatPenyesuaianBankAtomic({
      id_item: item.id_item,
      actor_id: actorId,
      deskripsi: input.deskripsi ?? null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/sudah ditutup|sudah difinalisasi|sudah dicocokkan/i.test(message)) {
      throw new RekonsiliasiBankError(409, message);
    }
    throw error;
  }

  // Segarkan saldo buku besar & selisih header setelah jurnal penyesuaian masuk.
  const { mutations } = await loadKasLedger();
  const saldoRk = toCents(session.saldo_rekening_koran);
  const saldoBb = saldoSampai(mutations, String(session.periode_akhir).slice(0, 10));
  await repository.updateRekonsiliasiHeader(
    id,
    {
      saldo_buku_besar: centsToDecimalString(saldoBb),
      selisih: centsToDecimalString(saldoRk - saldoBb),
    },
    { onlyIfDraft: true },
  );

  await writeAuditTrail({
    nama_tabel: "rekonsiliasi_bank_item",
    rekaman_id: item.id_item,
    aksi: PENYESUAIAN_BANK,
    actorId,
    nilai_lama: { jurnal_detail_id: null, status_cocok: item.status_cocok },
    nilai_baru: {
      jurnal_id: result.jurnal_id,
      jurnal_detail_id: result.jurnal_detail_id,
      arah: item.arah,
      nominal: toRupiah(toCents(item.nominal)),
      akun: item.arah === "KELUAR" ? "Dr 5106 / Cr 1101" : "Dr 1101 / Cr 4201",
    },
    alasan: input.deskripsi ?? `Penyesuaian bank: ${item.deskripsi}`,
  });
  return { ...(await getBankReconciliation(id)), adjustment: result };
}

// ── FINALISASI ────────────────────────────────────────────

export async function finalizeBankReconciliation(rawId: unknown, actorId: number) {
  const id = parseOrThrow(idSchema, rawId);
  const session = await requireSession(id);
  requireDraft(session);

  const [items, { mutations }] = await Promise.all([
    repository.listRekonsiliasiItems(id),
    loadKasLedger(),
  ]);
  const saldoRk = toCents(session.saldo_rekening_koran);
  const saldoBb = saldoSampai(mutations, String(session.periode_akhir).slice(0, 10));
  const selisih = saldoRk - saldoBb;
  if (selisih !== ZERO) {
    throw new RekonsiliasiBankError(
      409,
      `Rekonsiliasi belum dapat difinalisasi karena masih terdapat selisih ${formatRupiahCents(selisih)}.`,
    );
  }
  const pending = items.filter((i) => i.status_cocok !== "COCOK");
  if (pending.length > 0) {
    throw new RekonsiliasiBankError(
      409,
      `Masih ada ${pending.length} mutasi rekening koran yang belum cocok atau perlu penyesuaian.`,
    );
  }

  const byDetail = new Map(mutations.map((m) => [m.jurnal_detail_id, m]));
  const adjusted = items.some(
    (i) => i.jurnal_detail_id !== null && byDetail.get(Number(i.jurnal_detail_id))?.jenis_sumber === PENYESUAIAN_BANK,
  );
  const status = adjusted ? "DISESUAIKAN" : "SESUAI";
  const disetujuiAt = new Date().toISOString();

  const updated = await repository.updateRekonsiliasiHeader(
    id,
    {
      status,
      saldo_buku_besar: centsToDecimalString(saldoBb),
      selisih: "0.00",
      disetujui_oleh: actorId,
      disetujui_at: disetujuiAt,
    },
    { onlyIfDraft: true },
  );
  if (!updated) {
    throw new RekonsiliasiBankError(409, "Sesi rekonsiliasi sudah difinalisasi.");
  }

  await writeAuditTrail({
    nama_tabel: "rekonsiliasi_bank",
    rekaman_id: id,
    aksi: "FINALIZE",
    actorId,
    nilai_lama: { status: session.status },
    nilai_baru: { status, saldo_buku_besar: toRupiah(saldoBb), selisih: 0, disetujui_at: disetujuiAt },
    alasan: "Finalisasi rekonsiliasi bank",
  });
  return getBankReconciliation(id);
}
