/**
 * Laporan keuangan otomatis dari jurnal bersama (public.jurnal + jurnal_detail):
 * Neraca Saldo, Laba Rugi, Neraca, dan Arus Kas (metode langsung, akun 1101).
 *
 * Hanya jurnal berstatus "Diposting" yang dihitung. Seluruh hitungan uang memakai
 * sen (BigInt) dan tanggal dibandingkan sebagai string YYYY-MM-DD, tanpa Date,
 * sehingga tidak ada pergeseran zona waktu.
 */
import { z } from "zod";

import * as repository from "./akuntansi.repository";
import type { AkunRow, JurnalDetailRow, JurnalRow } from "./akuntansi.types";

export const JURNAL_PENUTUP = "JURNAL_PENUTUP";
export const PENYESUAIAN_BANK = "PENYESUAIAN_BANK";
const POSTED = "Diposting";
const DRAFT = "Draft";
const KAS_BANK_KODE = "1101";
const HPP_KODE = "5105";

const ZERO = BigInt(0);
const HUNDRED = BigInt(100);

export class LaporanKeuanganError extends Error {
  constructor(
    public status: 400 | 422,
    message: string,
  ) {
    super(message);
  }
}

export function toCents(value: number | string | null | undefined): bigint {
  if (value === null || value === undefined || value === "") return ZERO;
  const text = String(value).trim();
  const match = /^(-)?(\d+)(?:\.(\d{1,2})\d*)?$/.exec(text);
  if (!match) throw new LaporanKeuanganError(422, `Nilai uang tidak valid: ${text}`);
  const cents = BigInt(match[2]) * HUNDRED + BigInt((match[3] ?? "").padEnd(2, "0"));
  return match[1] ? -cents : cents;
}

export function toRupiah(cents: bigint): number {
  return Number(cents) / 100;
}

const isoDate = z.iso.date({ error: "Tanggal wajib berformat YYYY-MM-DD" });

export const statementQuerySchema = z
  .object({
    dateFrom: z.preprocess((v) => (v === "" ? undefined : v), isoDate.optional()),
    dateTo: z.preprocess((v) => (v === "" ? undefined : v), isoDate.optional()),
  })
  .refine((q) => !q.dateFrom || !q.dateTo || q.dateFrom <= q.dateTo, {
    error: "dateFrom tidak boleh setelah dateTo",
    path: ["dateFrom"],
  });

export type StatementQuery = z.infer<typeof statementQuerySchema>;

type Kelompok = "ASET" | "LIABILITAS" | "EKUITAS" | "PENDAPATAN" | "BEBAN" | "LAINNYA";

function kelompokAkun(kode: string | null): Kelompok {
  switch ((kode ?? "").trim().charAt(0)) {
    case "1":
      return "ASET";
    case "2":
      return "LIABILITAS";
    case "3":
      return "EKUITAS";
    case "4":
      return "PENDAPATAN";
    case "5":
      return "BEBAN";
    default:
      return "LAINNYA";
  }
}

/** Akun nominal ditutup ke Laba Ditahan saat tutup buku. */
export function isNominalAccount(kode: string | null): boolean {
  const k = kelompokAkun(kode);
  return k === "PENDAPATAN" || k === "BEBAN";
}

type Sums = { debit: bigint; kredit: bigint };

function addTo(map: Map<number, Sums>, akunId: number, line: JurnalDetailRow) {
  const sums = map.get(akunId) ?? { debit: ZERO, kredit: ZERO };
  sums.debit += toCents(line.debit);
  sums.kredit += toCents(line.kredit);
  map.set(akunId, sums);
}

type Line = { jurnal: JurnalRow; detail: JurnalDetailRow };

/** Jurnal Diposting beserta barisnya, sekali baca untuk semua laporan. */
export async function loadPostedLedger() {
  const [akunRows, jurnalRows] = await Promise.all([
    repository.listAkun(),
    repository.listAllJurnalRows(),
  ]);
  const posted = jurnalRows.filter((j) => j.status === POSTED && j.tanggal_jurnal);
  const details = await repository.findDetailsByJurnalIds(posted.map((j) => j.jurnal_id));
  const jurnalById = new Map(posted.map((j) => [j.jurnal_id, j]));
  const lines: Line[] = [];
  for (const detail of details) {
    const jurnal = jurnalById.get(detail.jurnal_id);
    if (jurnal) lines.push({ jurnal, detail });
  }
  return { akunRows, jurnalRows, lines };
}

const tanggalOf = (line: Line) => String(line.jurnal.tanggal_jurnal).slice(0, 10);

function inRange(tanggal: string, dateFrom?: string, dateTo?: string) {
  if (dateFrom && tanggal < dateFrom) return false;
  if (dateTo && tanggal > dateTo) return false;
  return true;
}

function sumByAkun(lines: Line[], predicate: (line: Line) => boolean) {
  const sums = new Map<number, Sums>();
  for (const line of lines) {
    if (predicate(line)) addTo(sums, line.detail.akun_id, line.detail);
  }
  return sums;
}

function sortedAkun(akunRows: AkunRow[]) {
  return [...akunRows].sort((a, b) =>
    String(a.akun_kode ?? "").localeCompare(String(b.akun_kode ?? "")),
  );
}

/**
 * Saldo bersih akun nominal (4xxx kredit-debit dikurangi 5xxx debit-kredit) untuk
 * baris yang lolos predicate. Positif = laba.
 */
function netIncomeCents(akunById: Map<number, AkunRow>, sums: Map<number, Sums>) {
  let total = ZERO;
  for (const [akunId, s] of sums) {
    const k = kelompokAkun(akunById.get(akunId)?.akun_kode ?? null);
    if (k === "PENDAPATAN" || k === "BEBAN") total += s.kredit - s.debit;
  }
  return total;
}

type CashCategory = { key: string; label: string; aktivitas: "OPERASI" | "INVESTASI" | "PENDANAAN" };

const CASH_CATEGORIES: CashCategory[] = [
  { key: "pelanggan", label: "Penerimaan dari pelanggan", aktivitas: "OPERASI" },
  { key: "pemasok", label: "Pembayaran ke pemasok", aktivitas: "OPERASI" },
  { key: "gaji", label: "Pembayaran gaji karyawan", aktivitas: "OPERASI" },
  { key: "pajak", label: "Pembayaran pajak", aktivitas: "OPERASI" },
  { key: "penyesuaian_bank", label: "Penyesuaian bank", aktivitas: "OPERASI" },
  { key: "operasi_lainnya", label: "Aktivitas operasi lainnya", aktivitas: "OPERASI" },
  { key: "investasi", label: "Mutasi kas aktivitas investasi", aktivitas: "INVESTASI" },
  { key: "pendanaan", label: "Mutasi kas aktivitas pendanaan", aktivitas: "PENDANAAN" },
];

function cashCategoryKey(jurnal: JurnalRow, counterKelompok: Set<Kelompok>): string {
  const sumber = String(jurnal.jenis_sumber ?? "").toUpperCase();
  if (sumber === PENYESUAIAN_BANK) return "penyesuaian_bank";
  if (sumber.includes("PAJAK") || String(jurnal.siklus) === "perpajakan") return "pajak";
  if (sumber.includes("INVESTASI")) return "investasi";
  if (sumber.includes("PENDANAAN") || counterKelompok.has("EKUITAS")) return "pendanaan";
  switch (jurnal.siklus) {
    case "pendapatan":
      return "pelanggan";
    case "pengeluaran":
      return "pemasok";
    case "penggajian":
      return "gaji";
    default:
      return "operasi_lainnya";
  }
}

export async function getFinancialStatements(rawQuery: unknown) {
  const parsed = statementQuerySchema.safeParse(rawQuery);
  if (!parsed.success) {
    throw new LaporanKeuanganError(422, parsed.error.issues[0]?.message ?? "Query tidak valid");
  }
  const { dateFrom, dateTo } = parsed.data;
  const { akunRows, jurnalRows, lines } = await loadPostedLedger();
  const akunById = new Map(akunRows.map((a) => [a.akun_id, a]));
  const akunSorted = sortedAkun(akunRows);

  const draftJournalCount = jurnalRows.filter(
    (j) =>
      j.status === DRAFT &&
      (!j.tanggal_jurnal || inRange(String(j.tanggal_jurnal).slice(0, 10), dateFrom, dateTo)),
  ).length;

  // Kumulatif s.d. dateTo, termasuk jurnal penutup (dipakai Neraca Saldo & Neraca).
  const cumulative = sumByAkun(lines, (l) => inRange(tanggalOf(l), undefined, dateTo));

  // ── Neraca Saldo ──
  let grandDebit = ZERO;
  let grandKredit = ZERO;
  const tbRows = [];
  for (const akun of akunSorted) {
    const s = cumulative.get(akun.akun_id);
    if (!s || (s.debit === ZERO && s.kredit === ZERO)) continue;
    const saldoNormalKredit = String(akun.saldo_normal ?? "").toLowerCase() === "kredit";
    const saldo = saldoNormalKredit ? s.kredit - s.debit : s.debit - s.kredit;
    grandDebit += s.debit;
    grandKredit += s.kredit;
    tbRows.push({
      akun_id: akun.akun_id,
      akun_kode: akun.akun_kode,
      akun_nama: akun.akun_nama,
      saldo_normal: akun.saldo_normal,
      total_debit: toRupiah(s.debit),
      total_kredit: toRupiah(s.kredit),
      saldo_akhir: toRupiah(saldo),
    });
  }

  // ── Laba Rugi (rentang, tanpa jurnal penutup) ──
  const periodSums = sumByAkun(
    lines,
    (l) => inRange(tanggalOf(l), dateFrom, dateTo) && l.jurnal.jenis_sumber !== JURNAL_PENUTUP,
  );
  const revenue = [];
  const cogs = [];
  const opex = [];
  let totalRevenue = ZERO;
  let totalCogs = ZERO;
  let totalOpex = ZERO;
  for (const akun of akunSorted) {
    const s = periodSums.get(akun.akun_id);
    if (!s) continue;
    const kelompok = kelompokAkun(akun.akun_kode);
    const row = { akun_id: akun.akun_id, akun_kode: akun.akun_kode, akun_nama: akun.akun_nama };
    if (kelompok === "PENDAPATAN") {
      const amount = s.kredit - s.debit;
      totalRevenue += amount;
      revenue.push({ ...row, jumlah: toRupiah(amount) });
    } else if (kelompok === "BEBAN") {
      const amount = s.debit - s.kredit;
      if ((akun.akun_kode ?? "").trim() === HPP_KODE) {
        totalCogs += amount;
        cogs.push({ ...row, jumlah: toRupiah(amount) });
      } else {
        totalOpex += amount;
        opex.push({ ...row, jumlah: toRupiah(amount) });
      }
    }
  }
  const grossProfit = totalRevenue - totalCogs;
  const netIncome = grossProfit - totalOpex;

  // ── Neraca (kumulatif s.d. dateTo) ──
  const assets = [];
  const liabilities = [];
  const equity = [];
  let totalAssets = ZERO;
  let totalLiabilities = ZERO;
  let totalEquity = ZERO;
  let kasBankCents = ZERO;
  for (const akun of akunSorted) {
    const s = cumulative.get(akun.akun_id);
    if (!s) continue;
    const row = { akun_id: akun.akun_id, akun_kode: akun.akun_kode, akun_nama: akun.akun_nama };
    switch (kelompokAkun(akun.akun_kode)) {
      case "ASET": {
        const amount = s.debit - s.kredit;
        totalAssets += amount;
        assets.push({ ...row, jumlah: toRupiah(amount) });
        if ((akun.akun_kode ?? "").trim() === KAS_BANK_KODE) kasBankCents = amount;
        break;
      }
      case "LIABILITAS": {
        const amount = s.kredit - s.debit;
        totalLiabilities += amount;
        liabilities.push({ ...row, jumlah: toRupiah(amount) });
        break;
      }
      case "EKUITAS": {
        const amount = s.kredit - s.debit;
        totalEquity += amount;
        equity.push({ ...row, jumlah: toRupiah(amount) });
        break;
      }
      default:
        break;
    }
  }
  // Jurnal penutup ikut dihitung: laba bulan yang sudah ditutup sudah berada di
  // 3102 dan saldo nominalnya nol, sehingga tidak terhitung dua kali.
  const currentEarnings = netIncomeCents(akunById, cumulative);
  totalEquity += currentEarnings;
  equity.push({
    akun_id: null,
    akun_kode: null,
    akun_nama: "Laba/(Rugi) Bersih Periode Berjalan",
    jumlah: toRupiah(currentEarnings),
  });

  // ── Arus Kas (metode langsung, akun 1101) ──
  const kasIds = new Set(
    akunRows.filter((a) => (a.akun_kode ?? "").trim() === KAS_BANK_KODE).map((a) => a.akun_id),
  );
  let openingCash = ZERO;
  const kasByJurnal = new Map<number, bigint>();
  const counterByJurnal = new Map<number, Set<Kelompok>>();
  for (const line of lines) {
    const tanggal = tanggalOf(line);
    if (dateTo && tanggal > dateTo) continue;
    const isKas = kasIds.has(line.detail.akun_id);
    if (dateFrom && tanggal < dateFrom) {
      if (isKas) openingCash += toCents(line.detail.debit) - toCents(line.detail.kredit);
      continue;
    }
    const id = line.jurnal.jurnal_id;
    if (isKas) {
      kasByJurnal.set(
        id,
        (kasByJurnal.get(id) ?? ZERO) + toCents(line.detail.debit) - toCents(line.detail.kredit),
      );
    } else {
      const set = counterByJurnal.get(id) ?? new Set<Kelompok>();
      set.add(kelompokAkun(akunById.get(line.detail.akun_id)?.akun_kode ?? null));
      counterByJurnal.set(id, set);
    }
  }
  const jurnalById = new Map(lines.map((l) => [l.jurnal.jurnal_id, l.jurnal]));
  const catTotals = new Map<string, { masuk: bigint; keluar: bigint; jumlahJurnal: number }>();
  for (const [jurnalId, net] of kasByJurnal) {
    if (net === ZERO) continue;
    const key = cashCategoryKey(jurnalById.get(jurnalId)!, counterByJurnal.get(jurnalId) ?? new Set());
    const t = catTotals.get(key) ?? { masuk: ZERO, keluar: ZERO, jumlahJurnal: 0 };
    if (net > ZERO) t.masuk += net;
    else t.keluar -= net;
    t.jumlahJurnal += 1;
    catTotals.set(key, t);
  }
  const sections = (["OPERASI", "INVESTASI", "PENDANAAN"] as const).map((aktivitas) => {
    let net = ZERO;
    const items = CASH_CATEGORIES.filter((c) => c.aktivitas === aktivitas).flatMap((c) => {
      const t = catTotals.get(c.key);
      if (!t) return [];
      net += t.masuk - t.keluar;
      return [
        {
          key: c.key,
          label: c.label,
          kas_masuk: toRupiah(t.masuk),
          kas_keluar: toRupiah(t.keluar),
          neto: toRupiah(t.masuk - t.keluar),
          jumlah_jurnal: t.jumlahJurnal,
        },
      ];
    });
    return { aktivitas, items, neto: toRupiah(net), netCents: net };
  });
  const netCashChange = sections.reduce((acc, s) => acc + s.netCents, ZERO);
  const closingCash = openingCash + netCashChange;

  return {
    dateFrom: dateFrom ?? null,
    dateTo: dateTo ?? null,
    draftJournalCount,
    trialBalance: {
      rows: tbRows,
      grand_debit: toRupiah(grandDebit),
      grand_kredit: toRupiah(grandKredit),
      balanced: grandDebit === grandKredit,
    },
    incomeStatement: {
      revenue,
      cogs,
      operatingExpenses: opex,
      totalRevenue: toRupiah(totalRevenue),
      totalCogs: toRupiah(totalCogs),
      grossProfit: toRupiah(grossProfit),
      totalOperatingExpenses: toRupiah(totalOpex),
      netIncome: toRupiah(netIncome),
    },
    balanceSheet: {
      assets,
      liabilities,
      equity,
      totalAssets: toRupiah(totalAssets),
      totalLiabilities: toRupiah(totalLiabilities),
      totalEquity: toRupiah(totalEquity),
      totalLiabilitiesAndEquity: toRupiah(totalLiabilities + totalEquity),
      balanced: totalAssets === totalLiabilities + totalEquity,
    },
    cashFlow: {
      openingCash: toRupiah(openingCash),
      sections: sections.map(({ netCents: _omit, ...rest }) => {
        void _omit;
        return rest;
      }),
      netCashChange: toRupiah(netCashChange),
      closingCash: toRupiah(closingCash),
      cashAccountBalance: toRupiah(kasBankCents),
      reconciled: closingCash === kasBankCents,
    },
  };
}
