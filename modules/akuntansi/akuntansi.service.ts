import { z } from "zod";

import * as repository from "./akuntansi.repository";
import {
  createJurnalSiklusSchema,
  jurnalIdSchema,
  periodeSchema,
} from "./akuntansi.schema";
import type {
  AkunRow,
  JurnalDetailRow,
  JurnalRow,
  SiklusJurnal,
} from "./akuntansi.types";

export class AkuntansiError extends Error {
  constructor(
    public status: 400 | 404 | 409 | 422,
    message: string
  ) {
    super(message);
  }
}

const ZERO = BigInt(0);
const HUNDRED = BigInt(100);

// Semua hitungan uang memakai sen (BigInt) agar tidak ada selisih floating-point.
function toCents(value: number | string | null | undefined): bigint {
  if (value === null || value === undefined || value === "") return ZERO;
  const text = String(value).trim();
  const match = /^(-)?(\d+)(?:\.(\d{1,2})\d*)?$/.exec(text);
  if (!match) {
    throw new AkuntansiError(422, `Nilai uang tidak valid: ${text}`);
  }
  const cents = BigInt(match[2]) * HUNDRED + BigInt((match[3] ?? "").padEnd(2, "0"));
  return match[1] ? -cents : cents;
}

function toRupiah(cents: bigint): number {
  return Number(cents) / 100;
}

function centsToDecimalString(cents: bigint): string {
  const integer = cents / HUNDRED;
  const decimal = String(cents % HUNDRED).padStart(2, "0");
  return `${integer.toString()}.${decimal}`;
}

function currentPeriodeJakarta(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${values.year}-${values.month}`;
}

function periodeRange(periode: string) {
  const [year, month] = periode.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    tanggal_mulai: `${periode}-01`,
    tanggal_akhir: `${periode}-${String(lastDay).padStart(2, "0")}`,
  };
}

function parsePeriode(raw: unknown): string {
  if (raw === undefined || raw === null || raw === "") return currentPeriodeJakarta();
  const parsed = periodeSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AkuntansiError(422, "Periode harus berformat YYYY-MM");
  }
  return parsed.data;
}

function akunLabel(akun: AkunRow | undefined) {
  return {
    akun_kode: akun?.akun_kode ?? null,
    akun_nama: akun?.akun_nama ?? "Akun tidak ditemukan",
  };
}

function sumLines(lines: JurnalDetailRow[]) {
  let debit = ZERO;
  let kredit = ZERO;
  for (const line of lines) {
    debit += toCents(line.debit);
    kredit += toCents(line.kredit);
  }
  return { debit, kredit };
}

// ── KUNCI PERIODE ─────────────────────────────────────────

/** Tolak (409) jurnal yang tanggalnya jatuh pada periode yang sudah DITUTUP. */
export async function assertPeriodOpen(tanggalJurnal: string) {
  const [tahun, bulan] = tanggalJurnal.slice(0, 7).split("-").map(Number);
  if (!Number.isInteger(tahun) || !Number.isInteger(bulan)) {
    throw new AkuntansiError(422, "Tanggal jurnal wajib berformat YYYY-MM-DD");
  }
  let periode: Awaited<ReturnType<typeof repository.findPeriodeAkuntansi>> = null;
  try {
    periode = await repository.findPeriodeAkuntansi(tahun, bulan);
  } catch (error) {
    // Sebelum migrasi 033 tabel belum ada: anggap semua periode terbuka.
    const code = (error as { code?: string } | null)?.code;
    if (code === "42P01" || code === "PGRST205") return;
    throw error;
  }
  if (periode?.status === "DITUTUP") {
    throw new AkuntansiError(409, `Periode akuntansi ${tanggalJurnal.slice(0, 7)} sudah ditutup`);
  }
}

// ── AKUN ───────────────────────────────────────────────────

export async function listAkun() {
  return repository.listAkun();
}

// ── JURNAL UMUM ────────────────────────────────────────────

export async function listJurnal(siklus: SiklusJurnal, rawPeriode?: unknown) {
  const periode = parsePeriode(rawPeriode);
  const jurnals = await repository.listJurnalBySiklus(siklus, periodeRange(periode));
  const details = await repository.findDetailsByJurnalIds(
    jurnals.map((j) => j.jurnal_id)
  );

  const linesByJurnal = new Map<number, JurnalDetailRow[]>();
  for (const line of details) {
    const list = linesByJurnal.get(line.jurnal_id) ?? [];
    list.push(line);
    linesByJurnal.set(line.jurnal_id, list);
  }

  const items = jurnals.map((jurnal) => {
    const lines = linesByJurnal.get(jurnal.jurnal_id) ?? [];
    const total = sumLines(lines);
    return {
      ...jurnal,
      jumlah_baris: lines.length,
      total_debit: toRupiah(total.debit),
      total_kredit: toRupiah(total.kredit),
      seimbang: total.debit === total.kredit,
    };
  });

  return {
    periode,
    items,
    total: items.length,
    ringkasan: {
      draft: items.filter((j) => j.status === "Draft").length,
      diposting: items.filter((j) => j.status === "Diposting").length,
    },
  };
}

export async function getJurnalDetail(siklus: SiklusJurnal, rawId: unknown) {
  const id = jurnalIdSchema.parse(rawId);
  const jurnal = await repository.findJurnalById(id);

  // Jurnal siklus lain diperlakukan sebagai tidak ditemukan agar tidak bocor.
  if (!jurnal || jurnal.siklus !== siklus) {
    throw new AkuntansiError(404, "Jurnal tidak ditemukan pada siklus ini");
  }

  const [lines, akun] = await Promise.all([
    repository.findDetailsByJurnalIds([id]),
    repository.listAkun(),
  ]);
  const akunById = new Map(akun.map((a) => [a.akun_id, a]));
  const total = sumLines(lines);

  return {
    ...jurnal,
    details: lines.map((line) => ({
      jurnal_detail_id: line.jurnal_detail_id,
      akun_id: line.akun_id,
      ...akunLabel(akunById.get(line.akun_id)),
      debit: toRupiah(toCents(line.debit)),
      kredit: toRupiah(toCents(line.kredit)),
    })),
    total_debit: toRupiah(total.debit),
    total_kredit: toRupiah(total.kredit),
    seimbang: total.debit === total.kredit,
  };
}

export async function createJurnal(
  siklus: SiklusJurnal,
  rawInput: unknown,
  actorId: number
) {
  const input = createJurnalSiklusSchema.parse(rawInput);

  let totalDebit = ZERO;
  let totalKredit = ZERO;

  const details = input.details.map((line, index) => {
    const debit = toCents(line.debit);
    const kredit = toCents(line.kredit);

    if ((debit > ZERO) === (kredit > ZERO)) {
      throw new AkuntansiError(
        422,
        `Baris ${index + 1} harus berisi debit atau kredit saja`
      );
    }

    totalDebit += debit;
    totalKredit += kredit;

    return {
      akun_id: line.akun_id,
      debit: centsToDecimalString(debit),
      kredit: centsToDecimalString(kredit),
    };
  });

  if (totalDebit !== totalKredit) {
    throw new AkuntansiError(
      422,
      "Jurnal tidak seimbang: total debit harus sama dengan total kredit"
    );
  }

  const akun = await repository.listAkun();
  const akunIds = new Set(akun.map((a) => a.akun_id));
  const missing = details.findIndex((d) => !akunIds.has(d.akun_id));
  if (missing >= 0) {
    throw new AkuntansiError(422, `Akun pada baris ${missing + 1} tidak ditemukan`);
  }

  await assertPeriodOpen(input.tanggal_jurnal);

  const jurnalId = await repository.createJurnalAtomic({
    siklus,
    tanggal_jurnal: input.tanggal_jurnal,
    deskripsi: input.deskripsi,
    dibuat_oleh: actorId,
    details,
  });

  return getJurnalDetail(siklus, jurnalId);
}

export async function postJurnal(
  siklus: SiklusJurnal,
  rawId: unknown,
  actorId: number
) {
  const id = jurnalIdSchema.parse(rawId);
  const jurnal = await repository.findJurnalById(id);

  if (!jurnal || jurnal.siklus !== siklus) {
    throw new AkuntansiError(404, "Jurnal tidak ditemukan pada siklus ini");
  }
  if (jurnal.status !== "Draft") {
    throw new AkuntansiError(422, "Hanya jurnal Draft yang dapat diposting");
  }

  if (jurnal.tanggal_jurnal) await assertPeriodOpen(String(jurnal.tanggal_jurnal));

  // Validasi final + insert buku besar + ubah status terjadi dalam satu transaksi DB.
  await repository.postJurnalAtomic({ jurnal_id: id, siklus, actor_id: actorId });

  return getJurnalDetail(siklus, id);
}

const financeJournalUpdateSchema = z
  .object({
    tanggal_jurnal: z.iso.date(),
    deskripsi: z.string().trim().min(1).max(500),
    details: z
      .array(
        z.object({
          akun_id: z.number().int().positive(),
          debit: z.union([z.number(), z.string()]),
          kredit: z.union([z.number(), z.string()]),
        }),
      )
      .min(2)
      .max(200),
  })
  .strict();

export async function listFinanceJournals(actorId: number) {
  const [sharedRows, payrollRows] = await Promise.all([
    repository.listAllJurnalRows(),
    repository.listPayrollJournalRows(),
  ]);
  const details = await repository.findDetailsByJurnalIds(
    sharedRows.map((row) => row.jurnal_id),
  );
  const totalsByJournal = new Map<number, { debit: bigint; kredit: bigint }>();
  for (const detail of details) {
    const total = totalsByJournal.get(detail.jurnal_id) ?? {
      debit: ZERO,
      kredit: ZERO,
    };
    total.debit += toCents(detail.debit);
    total.kredit += toCents(detail.kredit);
    totalsByJournal.set(detail.jurnal_id, total);
  }

  const shared = sharedRows.map((row) => {
    const total = totalsByJournal.get(row.jurnal_id) ?? {
      debit: ZERO,
      kredit: ZERO,
    };
    return {
      key: `journal-${row.jurnal_id}`,
      jurnal_id: row.jurnal_id,
      siklus: row.siklus,
      no_jurnal: row.no_jurnal,
      tanggal_jurnal: row.tanggal_jurnal,
      deskripsi: row.deskripsi,
      jenis_sumber: row.jenis_sumber,
      status: row.status,
      total_debit: toRupiah(total.debit),
      total_kredit: toRupiah(total.kredit),
      dibuat_oleh: row.dibuat_oleh,
      can_edit: row.dibuat_oleh === actorId && row.status === "Draft",
      legacy_payroll: false,
    };
  });

  const payroll = payrollRows.map((row) => ({
    key: `payroll-${row.id_jurnal}`,
    jurnal_id: row.id_jurnal,
    siklus: "penggajian" as const,
    no_jurnal: `PAY-${row.id_jurnal}`,
    tanggal_jurnal: row.tgl_jurnal,
    deskripsi: `Payroll #${row.id_penggajian}, akun #${row.akun_id}`,
    jenis_sumber: "JURNAL_PAYROLL",
    status: row.status_posting === "Posted" ? "Diposting" : row.status_posting,
    total_debit: Number(row.debit ?? 0),
    total_kredit: Number(row.kredit ?? 0),
    dibuat_oleh: null,
    can_edit: false,
    legacy_payroll: true,
  }));

  return [...shared, ...payroll].sort((a, b) =>
    String(b.tanggal_jurnal ?? "").localeCompare(
      String(a.tanggal_jurnal ?? ""),
    ),
  );
}

export async function getFinanceJournalDetail(rawId: unknown) {
  const id = jurnalIdSchema.parse(rawId);
  const jurnal = await repository.findJurnalById(id);
  if (!jurnal) throw new AkuntansiError(404, "Jurnal tidak ditemukan");
  return getJurnalDetail(jurnal.siklus, id);
}

export async function updateOwnFinanceJournal(
  rawId: unknown,
  rawInput: unknown,
  actorId: number,
) {
  const id = jurnalIdSchema.parse(rawId);
  const jurnal = await repository.findJurnalById(id);
  if (!jurnal || jurnal.dibuat_oleh !== actorId) {
    throw new AkuntansiError(404, "Jurnal tidak ditemukan atau bukan milik Anda");
  }
  if (jurnal.status !== "Draft") {
    throw new AkuntansiError(422, "Hanya Draft milik sendiri yang dapat diperbarui");
  }

  const input = financeJournalUpdateSchema.parse(rawInput);
  if (jurnal.tanggal_jurnal) await assertPeriodOpen(String(jurnal.tanggal_jurnal));
  await assertPeriodOpen(input.tanggal_jurnal);
  let totalDebit = ZERO;
  let totalKredit = ZERO;
  const details = input.details.map((line, index) => {
    const debit = toCents(line.debit);
    const kredit = toCents(line.kredit);
    if (debit < ZERO || kredit < ZERO || (debit > ZERO) === (kredit > ZERO)) {
      throw new AkuntansiError(
        422,
        `Baris ${index + 1} harus berisi debit atau kredit positif saja`,
      );
    }
    totalDebit += debit;
    totalKredit += kredit;
    return {
      akun_id: line.akun_id,
      debit: centsToDecimalString(debit),
      kredit: centsToDecimalString(kredit),
    };
  });

  if (totalDebit !== totalKredit) {
    throw new AkuntansiError(422, "Jurnal tidak seimbang");
  }

  const accounts = await repository.listAkun();
  const accountIds = new Set(accounts.map((account) => account.akun_id));
  if (details.some((detail) => !accountIds.has(detail.akun_id))) {
    throw new AkuntansiError(422, "Terdapat akun jurnal yang tidak ditemukan");
  }

  try {
    await repository.updateJurnalDraftAtomic({
      jurnal_id: id,
      actor_id: actorId,
      tanggal_jurnal: input.tanggal_jurnal,
      deskripsi: input.deskripsi,
      details,
    });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.includes("bukan milik Anda")) {
        throw new AkuntansiError(404, "Jurnal tidak ditemukan atau bukan milik Anda");
      }
      if (
        error.message.includes("Hanya jurnal Draft") ||
        error.message.includes("Jurnal tidak seimbang") ||
        error.message.includes("tidak dapat diubah") ||
        error.message.includes("wajib diisi") ||
        error.message.includes("minimal memiliki") ||
        error.message.includes("Akun pada baris")
      ) {
        throw new AkuntansiError(422, error.message);
      }
    }
    throw error;
  }

  return getJurnalDetail(jurnal.siklus, id);
}

// ── BUKU BESAR ─────────────────────────────────────────────

interface TransaksiBukuBesar {
  buku_besar_id: number;
  jurnal_id: number;
  no_jurnal: string | null;
  tanggal_jurnal: string | null;
  deskripsi: string | null;
  debit: number;
  kredit: number;
  saldo: number;
}

export async function getBukuBesar(siklus: SiklusJurnal, rawPeriode?: unknown) {
  const periode = parsePeriode(rawPeriode);

  const [akun, jurnals] = await Promise.all([
    repository.listAkun(),
    repository.listJurnalBySiklus(siklus),
  ]);
  const details = await repository.findDetailsByJurnalIds(
    jurnals.map((j) => j.jurnal_id)
  );
  const bukuBesar = await repository.findBukuBesarByDetailIds(
    details.map((d) => d.jurnal_detail_id)
  );

  const jurnalById = new Map<number, JurnalRow>(jurnals.map((j) => [j.jurnal_id, j]));
  const detailById = new Map(details.map((d) => [d.jurnal_detail_id, d]));

  // Kumpulkan saldo awal (periode sebelumnya) dan mutasi periode berjalan per akun.
  const saldoAwal = new Map<number, bigint>();
  const mutasiDebit = new Map<number, bigint>();
  const mutasiKredit = new Map<number, bigint>();
  const transaksiMentah = new Map<
    number,
    Array<Omit<TransaksiBukuBesar, "saldo" | "debit" | "kredit"> & {
      debit: bigint;
      kredit: bigint;
    }>
  >();

  for (const row of bukuBesar) {
    const detail = detailById.get(row.jurnal_detail_id);
    const jurnal = detail ? jurnalById.get(detail.jurnal_id) : undefined;
    const rowPeriode = row.periode ?? jurnal?.tanggal_jurnal?.slice(0, 7) ?? "";
    const debit = toCents(row.debit);
    const kredit = toCents(row.kredit);

    if (rowPeriode < periode) {
      saldoAwal.set(row.akun_id, (saldoAwal.get(row.akun_id) ?? ZERO) + debit - kredit);
    } else if (rowPeriode === periode) {
      mutasiDebit.set(row.akun_id, (mutasiDebit.get(row.akun_id) ?? ZERO) + debit);
      mutasiKredit.set(row.akun_id, (mutasiKredit.get(row.akun_id) ?? ZERO) + kredit);
      const list = transaksiMentah.get(row.akun_id) ?? [];
      list.push({
        buku_besar_id: row.buku_besar_id,
        jurnal_id: detail?.jurnal_id ?? 0,
        no_jurnal: jurnal?.no_jurnal ?? null,
        tanggal_jurnal: jurnal?.tanggal_jurnal ?? null,
        deskripsi: jurnal?.deskripsi ?? null,
        debit,
        kredit,
      });
      transaksiMentah.set(row.akun_id, list);
    }
  }

  let totalDebit = ZERO;
  let totalKredit = ZERO;
  let neracaSaldo = ZERO;

  const akunList = akun.map((a) => {
    // Saldo ditampilkan mengikuti saldo normal akun (Kredit = kredit - debit).
    const faktor = a.saldo_normal === "Kredit" ? BigInt(-1) : BigInt(1);
    const awal = saldoAwal.get(a.akun_id) ?? ZERO;
    const debit = mutasiDebit.get(a.akun_id) ?? ZERO;
    const kredit = mutasiKredit.get(a.akun_id) ?? ZERO;
    const akhir = awal + debit - kredit;

    totalDebit += debit;
    totalKredit += kredit;
    neracaSaldo += akhir;

    let berjalan = awal;
    const transaksi = (transaksiMentah.get(a.akun_id) ?? [])
      .sort(
        (x, y) =>
          String(x.tanggal_jurnal ?? "").localeCompare(String(y.tanggal_jurnal ?? "")) ||
          x.buku_besar_id - y.buku_besar_id
      )
      .map((t) => {
        berjalan += t.debit - t.kredit;
        return {
          ...t,
          debit: toRupiah(t.debit),
          kredit: toRupiah(t.kredit),
          saldo: toRupiah(berjalan * faktor),
        };
      });

    return {
      akun_id: a.akun_id,
      akun_kode: a.akun_kode,
      akun_nama: a.akun_nama,
      saldo_normal: a.saldo_normal,
      saldo_awal: toRupiah(awal * faktor),
      debit: toRupiah(debit),
      kredit: toRupiah(kredit),
      saldo_akhir: toRupiah(akhir * faktor),
      transaksi,
    };
  });

  return {
    periode,
    akun: akunList,
    ringkasan: {
      total_debit: toRupiah(totalDebit),
      total_kredit: toRupiah(totalKredit),
      akun_bermutasi: akunList.filter((a) => a.transaksi.length > 0).length,
    },
    kesesuaian: cekKesesuaian(jurnals, details, bukuBesar, neracaSaldo),
  };
}

// Menguji kesesuaian buku besar terhadap jurnal yang diposting (poin 3 & 4).
function cekKesesuaian(
  jurnals: JurnalRow[],
  details: JurnalDetailRow[],
  bukuBesar: Awaited<ReturnType<typeof repository.findBukuBesarByDetailIds>>,
  neracaSaldo: bigint
) {
  const statusByJurnal = new Map(jurnals.map((j) => [j.jurnal_id, j.status]));
  const bbByDetail = new Map<number, typeof bukuBesar>();
  for (const row of bukuBesar) {
    const list = bbByDetail.get(row.jurnal_detail_id) ?? [];
    list.push(row);
    bbByDetail.set(row.jurnal_detail_id, list);
  }

  let belumTercatat = 0;
  let tercatatGanda = 0;
  let draftTerposting = 0;
  let nilaiBerbeda = 0;

  for (const detail of details) {
    const rows = bbByDetail.get(detail.jurnal_detail_id) ?? [];
    const status = statusByJurnal.get(detail.jurnal_id);

    if (status === "Diposting") {
      if (rows.length === 0) belumTercatat += 1;
      if (rows.length > 1) tercatatGanda += 1;
    } else if (rows.length > 0) {
      draftTerposting += 1;
    }

    for (const row of rows) {
      if (
        toCents(row.debit) !== toCents(detail.debit) ||
        toCents(row.kredit) !== toCents(detail.kredit) ||
        row.akun_id !== detail.akun_id
      ) {
        nilaiBerbeda += 1;
      }
    }
  }

  const linesByJurnal = new Map<number, JurnalDetailRow[]>();
  for (const line of details) {
    const list = linesByJurnal.get(line.jurnal_id) ?? [];
    list.push(line);
    linesByJurnal.set(line.jurnal_id, list);
  }
  let jurnalTidakSeimbang = 0;
  for (const lines of linesByJurnal.values()) {
    const total = sumLines(lines);
    if (total.debit !== total.kredit) jurnalTidakSeimbang += 1;
  }

  return [
    {
      kode: "TERCATAT",
      label: "Setiap baris jurnal Diposting tercatat di buku besar",
      ok: belumTercatat === 0,
      detail: belumTercatat === 0 ? "Sesuai" : `${belumTercatat} baris belum tercatat`,
    },
    {
      kode: "TIDAK_GANDA",
      label: "Tidak ada jurnal yang terposting ganda",
      ok: tercatatGanda === 0,
      detail: tercatatGanda === 0 ? "Sesuai" : `${tercatatGanda} baris tercatat lebih dari sekali`,
    },
    {
      kode: "DRAFT_BERSIH",
      label: "Jurnal Draft belum masuk buku besar",
      ok: draftTerposting === 0,
      detail: draftTerposting === 0 ? "Sesuai" : `${draftTerposting} baris Draft ada di buku besar`,
    },
    {
      kode: "NILAI_SAMA",
      label: "Nilai buku besar sama dengan jurnal",
      ok: nilaiBerbeda === 0,
      detail: nilaiBerbeda === 0 ? "Sesuai" : `${nilaiBerbeda} baris berbeda nilai/akun`,
    },
    {
      kode: "JURNAL_SEIMBANG",
      label: "Setiap jurnal seimbang (debit = kredit)",
      ok: jurnalTidakSeimbang === 0,
      detail:
        jurnalTidakSeimbang === 0 ? "Sesuai" : `${jurnalTidakSeimbang} jurnal tidak seimbang`,
    },
    {
      kode: "NERACA_SALDO",
      label: "Total saldo akhir seluruh akun seimbang",
      ok: neracaSaldo === ZERO,
      detail: neracaSaldo === ZERO ? "Sesuai" : `Selisih Rp${toRupiah(neracaSaldo)}`,
    },
  ];
}

// ── LAPORAN KEUANGAN ──────────────────────────────────────

export {
  getFinancialStatements,
  LaporanKeuanganError,
} from "./laporan-keuangan.service";
export { closeAccountingPeriod, listAccountingPeriods } from "./periode-akuntansi.service";
export {
  adjustBankReconciliationItem,
  createBankReconciliation,
  finalizeBankReconciliation,
  getBankReconciliation,
  listBankReconciliations,
  matchBankReconciliationItem,
  RekonsiliasiBankError,
} from "./rekonsiliasi-bank.service";
export { cycleReportQuerySchema, getCycleReport } from "./laporan-siklus.service";
