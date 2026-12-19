/**
 * Tutup buku & kunci periode akuntansi bulanan (migrasi 033).
 *
 * Penutupan dikerjakan RPC `tutup_periode_akuntansi` dalam satu transaksi:
 * jurnal penutup dibuat lewat `create_jurnal_atomic` dan diposting lewat
 * `post_jurnal_atomic` selagi periode masih TERBUKA, lalu periode diubah
 * menjadi DITUTUP. Setelah itu trigger `trg_jurnal_kunci_periode` menolak
 * jurnal baru/ubahan pada bulan tersebut dari siklus mana pun.
 */
import { z } from "zod";

import * as repository from "./akuntansi.repository";
import { isNominalAccount, JURNAL_PENUTUP, toCents } from "./laporan-keuangan.service";
import { writeAuditTrail } from "@/modules/siklus-pengeluaran/audit-trail/audit-trail.writer";

const ZERO = BigInt(0);
const HUNDRED = BigInt(100);
const LABA_DITAHAN_KODE = "3102";

export class PeriodeAkuntansiError extends Error {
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

const pad2 = (n: number) => String(n).padStart(2, "0");
const periodeKey = (tahun: number, bulan: number) => `${tahun}-${pad2(bulan)}`;

function lastDayOf(tahun: number, bulan: number) {
  // Hanya untuk jumlah hari dalam bulan; tidak dipakai untuk membaca tanggal jurnal.
  return new Date(Date.UTC(tahun, bulan, 0)).getUTCDate();
}

export const closePeriodSchema = z
  .object({
    tahun: z.coerce.number().int().min(2000).max(2100),
    bulan: z.coerce.number().int().min(1).max(12),
    catatan: z.string().trim().max(500).optional().nullable(),
  })
  .strict();

export async function listAccountingPeriods() {
  const [periodRows, jurnalRows] = await Promise.all([
    repository.listPeriodeAkuntansi(),
    repository.listAllJurnalRows(),
  ]);

  const counts = new Map<string, { draft: number; diposting: number }>();
  for (const j of jurnalRows) {
    if (!j.tanggal_jurnal) continue;
    const key = String(j.tanggal_jurnal).slice(0, 7);
    const c = counts.get(key) ?? { draft: 0, diposting: 0 };
    if (j.status === "Draft") c.draft += 1;
    else if (j.status === "Diposting") c.diposting += 1;
    counts.set(key, c);
  }

  const byKey = new Map(periodRows.map((p) => [periodeKey(p.tahun, p.bulan), p]));
  const keys = new Set([...counts.keys(), ...byKey.keys()]);
  const closingIds = periodRows
    .map((p) => p.closing_jurnal_id)
    .filter((id): id is number => id !== null);
  const closingNumbers = new Map(
    jurnalRows.filter((j) => closingIds.includes(j.jurnal_id)).map((j) => [j.jurnal_id, j.no_jurnal]),
  );

  return [...keys]
    .sort((a, b) => b.localeCompare(a))
    .map((key) => {
      const [tahun, bulan] = key.split("-").map(Number);
      const row = byKey.get(key);
      const c = counts.get(key) ?? { draft: 0, diposting: 0 };
      return {
        periode: key,
        tahun,
        bulan,
        id_periode: row?.id_periode ?? null,
        status: row?.status ?? "TERBUKA",
        draftCount: c.draft,
        postedCount: c.diposting,
        closed_by: row?.closed_by ?? null,
        closed_at: row?.closed_at ?? null,
        closing_jurnal_id: row?.closing_jurnal_id ?? null,
        closing_no_jurnal: row?.closing_jurnal_id
          ? (closingNumbers.get(row.closing_jurnal_id) ?? null)
          : null,
        catatan: row?.catatan ?? null,
      };
    });
}

/**
 * Baris jurnal penutup: menolkan saldo akun 4xxx & 5xxx bulan tsb (tanpa jurnal
 * penutup lama) dan memindahkan selisihnya ke 3102 Laba Ditahan.
 */
async function buildClosingLines(tahun: number, bulan: number) {
  const prefix = periodeKey(tahun, bulan);
  const [akunRows, jurnalRows] = await Promise.all([
    repository.listAkun(),
    repository.listAllJurnalRows(),
  ]);
  const jurnals = jurnalRows.filter(
    (j) =>
      j.status === "Diposting" &&
      j.jenis_sumber !== JURNAL_PENUTUP &&
      String(j.tanggal_jurnal ?? "").slice(0, 7) === prefix,
  );
  const details = await repository.findDetailsByJurnalIds(jurnals.map((j) => j.jurnal_id));
  const akunById = new Map(akunRows.map((a) => [a.akun_id, a]));

  // saldo = kredit - debit per akun nominal.
  const saldo = new Map<number, bigint>();
  for (const d of details) {
    if (!isNominalAccount(akunById.get(d.akun_id)?.akun_kode ?? null)) continue;
    saldo.set(d.akun_id, (saldo.get(d.akun_id) ?? ZERO) + toCents(d.kredit) - toCents(d.debit));
  }

  const lines: Array<{ akun_id: number; debit: string; kredit: string }> = [];
  let netIncome = ZERO;
  const sorted = [...saldo.entries()].sort((a, b) =>
    String(akunById.get(a[0])?.akun_kode ?? "").localeCompare(String(akunById.get(b[0])?.akun_kode ?? "")),
  );
  for (const [akunId, value] of sorted) {
    if (value === ZERO) continue;
    netIncome += value;
    lines.push(
      value > ZERO
        ? { akun_id: akunId, debit: centsToDecimalString(value), kredit: "0.00" }
        : { akun_id: akunId, debit: "0.00", kredit: centsToDecimalString(-value) },
    );
  }

  if (netIncome !== ZERO) {
    const labaDitahan = akunRows.find((a) => (a.akun_kode ?? "").trim() === LABA_DITAHAN_KODE);
    if (!labaDitahan) {
      throw new PeriodeAkuntansiError(
        422,
        "Akun 3102 Laba Ditahan belum tersedia. Jalankan migrasi 033 terlebih dahulu.",
      );
    }
    lines.push(
      netIncome > ZERO
        ? { akun_id: labaDitahan.akun_id, debit: "0.00", kredit: centsToDecimalString(netIncome) }
        : { akun_id: labaDitahan.akun_id, debit: centsToDecimalString(-netIncome), kredit: "0.00" },
    );
  }

  return { lines, netIncome, draftCount: jurnalRows.filter(
    (j) => j.status === "Draft" && String(j.tanggal_jurnal ?? "").slice(0, 7) === prefix,
  ).length };
}

export async function closeAccountingPeriod(rawInput: unknown, actorId: number) {
  const parsed = closePeriodSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new PeriodeAkuntansiError(422, parsed.error.issues[0]?.message ?? "Input tidak valid");
  }
  const { tahun, bulan } = parsed.data;
  const catatan = parsed.data.catatan ?? null;
  const key = periodeKey(tahun, bulan);

  const existing = await repository.findPeriodeAkuntansi(tahun, bulan);
  if (existing?.status === "DITUTUP") {
    throw new PeriodeAkuntansiError(409, `Periode akuntansi ${key} sudah ditutup`);
  }

  const { lines, netIncome, draftCount } = await buildClosingLines(tahun, bulan);
  if (draftCount > 0) {
    throw new PeriodeAkuntansiError(
      409,
      `Masih ada ${draftCount} jurnal Draft pada periode ${key}. Posting atau perbaiki dulu sebelum tutup buku.`,
    );
  }

  let result;
  try {
    result = await repository.tutupPeriodeAtomic({
      tahun,
      bulan,
      actor_id: actorId,
      details: lines,
      catatan,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/sudah ditutup|Draft|berubah/i.test(message)) {
      throw new PeriodeAkuntansiError(409, message);
    }
    throw error;
  }

  const summary = {
    periode: key,
    tanggal_penutupan: `${key}-${pad2(lastDayOf(tahun, bulan))}`,
    status: "DITUTUP" as const,
    closing_jurnal_id: result.closing_jurnal_id,
    laba_bersih: Number(netIncome) / 100,
    jumlah_baris_penutup: lines.length,
    catatan,
  };

  await writeAuditTrail({
    nama_tabel: "periode_akuntansi",
    rekaman_id: result.id_periode,
    aksi: "TUTUP_BUKU",
    actorId,
    nilai_lama: existing ?? { tahun, bulan, status: "TERBUKA" },
    nilai_baru: summary,
    alasan: catatan ?? `Tutup buku periode ${key}`,
  });

  return { id_periode: result.id_periode, ...summary };
}
