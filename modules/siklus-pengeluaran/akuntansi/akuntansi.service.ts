import * as repository from "./akuntansi.repository";

import {
  createAkunSchema,
  createGrupAkunSchema,
  createJurnalSchema,
  jurnalIdSchema,
  listJurnalQuerySchema,
} from "./akuntansi.schema";

import type {
  BukuBesarInsert,
  BukuPembantuInsert,
  CreateAkunInput,
  CreateGrupAkunInput,
  CreateJurnalInput,
  JurnalDetailEnrichedRecord,
  JurnalDetailInsert,
  JurnalDetailRecord,
  JurnalInsert,
  JurnalListItem,
  JurnalListResult,
  JurnalWithDetails,
  ListJurnalOptions,
} from "./akuntansi.types";

const MAX_INTEGER_ID = 2147483647;
const MAX_MONEY_CENTS = BigInt("999999999999999999");
const ONE_HUNDRED = BigInt(100);
const ZERO = BigInt(0);

function requireActorId(actorId: number): number {
  if (
    !Number.isSafeInteger(actorId) ||
    actorId <= 0 ||
    actorId > MAX_INTEGER_ID
  ) {
    throw new Error("Identitas pengguna tidak valid");
  }

  return actorId;
}

function toCents(value: number | string): bigint {
  const text = String(value);

  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
    throw new Error("Format nilai uang tidak valid");
  }

  const [integerPart, decimalPart = ""] = text.split(".");

  const result =
    BigInt(integerPart) * ONE_HUNDRED +
    BigInt(decimalPart.padEnd(2, "0"));

  if (result > MAX_MONEY_CENTS) {
    throw new Error("Nilai uang melebihi batas NUMERIC(18,2)");
  }

  return result;
}


function fromCents(value: bigint): string {
  const isNegative = value < ZERO;
  const absoluteValue = isNegative ? -value : value;

  if (absoluteValue > MAX_MONEY_CENTS) {
    throw new Error("Nilai uang melebihi batas NUMERIC(18,2)");
  }

  const integerPart = absoluteValue / ONE_HUNDRED;
  const decimalPart = String(
    absoluteValue % ONE_HUNDRED,
  ).padStart(2, "0");

  return `${isNegative ? "-" : ""}${integerPart.toString()}.${decimalPart}`;
}


function getTodayJakarta(): string {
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

function getPeriod(date: string): string {
  return date.slice(0, 7);
}

/**
 * Membuat grup akun.
 */
export async function createGrupAkun(rawInput: unknown) {
  const input = createGrupAkunSchema.parse(
    rawInput,
  ) as CreateGrupAkunInput;

  return repository.createGrupAkun(input);
}

/**
 * Mengambil seluruh grup akun.
 */
export async function listGrupAkun() {
  return repository.listGrupAkun();
}

/**
 * Membuat akun dalam bagan akun.
 */
export async function createAkun(rawInput: unknown) {
  const input = createAkunSchema.parse(
    rawInput,
  ) as CreateAkunInput;

  const group = await repository.findGrupAkunById(
    input.grup_akun_id,
  );

  if (!group) {
    throw new Error("Grup akun tidak ditemukan");
  }

  return repository.createAkun(input);
}

/**
 * Mengambil seluruh akun.
 */
export async function listAkun() {
  return repository.listAkun();
}


/**
 * Membuat jurnal berstatus Draft.
 *
 * Header, detail jurnal, dan buku pembantu disimpan
 * secara berurutan. Jika penyimpanan gagal, sistem
 * mencoba membersihkan data jurnal yang sudah dibuat.
 */
export async function createJurnal(
  rawInput: unknown,
  actorId: number,
) {
  const validatedActorId = requireActorId(actorId);

  const input = createJurnalSchema.parse(
    rawInput,
  ) as CreateJurnalInput;

  if (
    input.jenis_sumber !== "PENGUJIAN" &&
    input.jenis_sumber !== "MANUAL"
  ) {
    const existingBySource = await repository.findJurnalBySource(
      input.jenis_sumber,
      input.sumber_id,
    );

    if (existingBySource) {
      throw new Error("Jurnal untuk sumber transaksi tersebut sudah ada");
    }
  }

  const accountIds = [
    ...new Set(input.details.map((detail) => detail.akun_id)),
  ];

  const accounts = await repository.findAkunByIds(accountIds);

  if (accounts.length !== accountIds.length) {
    throw new Error("Satu atau lebih akun jurnal tidak ditemukan");
  }

  let totalDebit = ZERO;
  let totalCredit = ZERO;

  const detailRows: Omit<JurnalDetailInsert, "jurnal_id">[] =
    input.details.map((detail) => {
      const debit = toCents(detail.debit);
      const credit = toCents(detail.kredit);

      if (debit > ZERO && credit > ZERO) {
        throw new Error(
          "Satu detail jurnal tidak boleh memiliki debit dan kredit sekaligus",
        );
      }

      if (debit === ZERO && credit === ZERO) {
        throw new Error(
          "Setiap detail jurnal harus memiliki debit atau kredit",
        );
      }

      totalDebit += debit;
      totalCredit += credit;

      return {
        akun_id: detail.akun_id,
        debit: fromCents(debit),
        kredit: fromCents(credit),
      };
    });

  if (totalDebit !== totalCredit) {
    throw new Error(
      "Jurnal tidak seimbang: total debit harus sama dengan total kredit",
    );
  }

  if (
    totalDebit > MAX_MONEY_CENTS ||
    totalCredit > MAX_MONEY_CENTS
  ) {
    throw new Error("Total jurnal melebihi batas NUMERIC(18,2)");
  }

  const header: Omit<JurnalInsert, "no_jurnal"> = {
    tanggal_jurnal: input.tanggal_jurnal,
    deskripsi: input.deskripsi,
    jenis_sumber: input.jenis_sumber,
    sumber_id: input.sumber_id,
    status: "Draft",
    siklus: "pengeluaran",
    dibuat_oleh: validatedActorId,
    diposting_oleh: null,
    tanggal_posting: null,
  };

  const created = await repository.createJurnal(header);

  const bukuPembantuRows: BukuPembantuInsert[] = (
    input.buku_pembantu ?? []
  ).map((item) => ({
    pemasok_id: item.pemasok_id,
    utang_id: item.utang_id,
    jurnal_id: created.jurnal_id,
    debit: fromCents(toCents(item.debit)),
    kredit: fromCents(toCents(item.kredit)),
    saldo: fromCents(toCents(item.saldo)),
  }));

  try {
    await repository.createJurnalDetails(
      detailRows.map((detail) => ({
        ...detail,
        jurnal_id: created.jurnal_id,
      })),
    );

    if (bukuPembantuRows.length > 0) {
      await repository.createBukuPembantu(bukuPembantuRows);
    }
  } catch (error) {
    let cleanupFailed = false;

    try {
      await repository.deleteBukuPembantu(created.jurnal_id);
    } catch {
      cleanupFailed = true;
    }

    try {
      await repository.deleteJurnal(created.jurnal_id);
    } catch {
      cleanupFailed = true;
    }

    if (cleanupFailed) {
      throw new Error(
        `Jurnal ${created.jurnal_id} gagal disimpan secara lengkap dan pembersihan data juga gagal. Periksa data jurnal sebelum mengulangi proses.`,
      );
    }

    throw error;
  }

  return getJurnalById(created.jurnal_id);
}

function sumJournalDetails(details: JurnalDetailRecord[]): {
  total_debit: string;
  total_kredit: string;
} {
  let debit = ZERO;
  let kredit = ZERO;

  for (const d of details) {
    debit += toCents(d.debit ?? "0");
    kredit += toCents(d.kredit ?? "0");
  }

  return {
    total_debit: fromCents(debit),
    total_kredit: fromCents(kredit),
  };
}

/**
 * Mengambil daftar jurnal beserta total debit dan kredit.
 */
export async function listJurnal(
  rawQuery: unknown = {},
): Promise<JurnalListResult> {
  const options = listJurnalQuerySchema.parse(rawQuery);

  const result = await repository.findAllJurnal(
    options as ListJurnalOptions,
  );

  if (result.items.length === 0) {
    return {
      items: [],
      total: result.total,
      nextCursor: result.nextCursor,
    };
  }

  const jurnalIds = result.items.map((item) => item.jurnal_id);
  const allDetails = await repository.findJurnalDetailsByJurnalIds(jurnalIds);

  const detailsByJurnal = new Map<number, JurnalDetailRecord[]>();
  for (const detail of allDetails) {
    const list = detailsByJurnal.get(detail.jurnal_id) ?? [];
    list.push(detail);
    detailsByJurnal.set(detail.jurnal_id, list);
  }

  const items: JurnalListItem[] = result.items.map((item) => {
    const totals = sumJournalDetails(detailsByJurnal.get(item.jurnal_id) ?? []);
    return {
      ...item,
      ...totals,
    };
  });

  return {
    items,
    total: result.total,
    nextCursor: result.nextCursor,
  };
}

/**
 * Mengambil detail jurnal beserta nama/kode akun dan total debit/kredit.
 */
export async function getJurnalById(
  rawId: unknown,
): Promise<JurnalWithDetails> {
  const id = jurnalIdSchema.parse(rawId);

  const jurnal = await repository.findJurnalById(id);

  if (!jurnal) {
    throw new Error("Jurnal tidak ditemukan");
  }

  const [details, bukuPembantu] = await Promise.all([
    repository.findJurnalDetails(id),
    repository.findBukuPembantuByJurnal(id),
  ]);

  const accountIds = [...new Set(details.map((d) => d.akun_id))];
  const accounts = await repository.findAkunByIds(accountIds);
  const accountById = new Map(accounts.map((a) => [a.akun_id, a]));

  const enrichedDetails: JurnalDetailEnrichedRecord[] = details.map((d) => {
    const account = accountById.get(d.akun_id);
    return {
      ...d,
      akun_kode: account?.akun_kode ?? null,
      akun_nama: account?.akun_nama ?? null,
    };
  });

  const totals = sumJournalDetails(details);

  return {
    ...jurnal,
    ...totals,
    details: enrichedDetails,
    buku_pembantu: bukuPembantu,
  };
}

async function resolvePengeluaranAccounts() {
  const accounts = await repository.findAkunByKodes(["1101", "1102", "2101"]);
  const byCode = new Map(
    accounts
      .filter((a) => a.akun_kode !== null)
      .map((a) => [a.akun_kode as string, a]),
  );

  const kasBank = byCode.get("1101");
  const persediaan = byCode.get("1102");
  const utangUsaha = byCode.get("2101");

  if (!kasBank || !persediaan || !utangUsaha) {
    throw new Error(
      "Master akun siklus pengeluaran (1101, 1102, 2101) belum lengkap di database",
    );
  }

  return { kasBank, persediaan, utangUsaha };
}

/**
 * Membentuk jurnal otomatis Draft untuk pengakuan utang (TRANSAKSI_UTANG):
 * Debit: 1102 Persediaan Bahan Baku
 * Kredit: 2101 Utang Usaha
 */
export async function createAutoJurnalForUtang(params: {
  utangId: number;
  tanggalJurnal: string;
  jumlahUtang: string | number;
  pemasokId: number | null;
  nomorFaktur?: string | null;
  namaPemasok?: string | null;
  actorId: number;
}): Promise<JurnalWithDetails> {
  const existing = await repository.findJurnalBySource(
    "TRANSAKSI_UTANG",
    params.utangId,
  );
  if (existing) {
    return getJurnalById(existing.jurnal_id);
  }

  const { persediaan, utangUsaha } = await resolvePengeluaranAccounts();
  const amount = fromCents(toCents(params.jumlahUtang));

  const fakturLabel = params.nomorFaktur ?? `#${params.utangId}`;
  const pemasokLabel = params.namaPemasok ? ` (${params.namaPemasok})` : "";

  return createJurnal(
    {
      tanggal_jurnal: params.tanggalJurnal,
      deskripsi: `Pengakuan utang faktur ${fakturLabel}${pemasokLabel}`,
      jenis_sumber: "TRANSAKSI_UTANG",
      sumber_id: params.utangId,
      details: [
        { akun_id: persediaan.akun_id, debit: amount, kredit: "0.00" },
        { akun_id: utangUsaha.akun_id, debit: "0.00", kredit: amount },
      ],
      buku_pembantu:
        params.pemasokId && params.pemasokId > 0
          ? [
              {
                pemasok_id: params.pemasokId,
                utang_id: params.utangId,
                debit: "0.00",
                kredit: amount,
                saldo: amount,
              },
            ]
          : undefined,
    },
    params.actorId,
  );
}

/**
 * Membentuk jurnal otomatis Draft untuk pembayaran utang (PEMBAYARAN):
 * Debit: 2101 Utang Usaha
 * Kredit: 1101 Kas/Bank
 */
export async function createAutoJurnalForPembayaran(params: {
  pembayaranId: number;
  noPembayaran?: string | null;
  tanggalPembayaran: string;
  jumlahPembayaran: string | number;
  allocations: Array<{
    utang_id: number;
    pemasok_id: number | null;
    jumlah_alokasi: string | number;
    sisa_baru?: string | number;
  }>;
  actorId: number;
}): Promise<JurnalWithDetails> {
  const existing = await repository.findJurnalBySource(
    "PEMBAYARAN",
    params.pembayaranId,
  );
  if (existing) {
    return getJurnalById(existing.jurnal_id);
  }

  const { kasBank, utangUsaha } = await resolvePengeluaranAccounts();
  const totalAmount = fromCents(toCents(params.jumlahPembayaran));

  const bukuPembantu = params.allocations
    .filter((a) => a.pemasok_id !== null && a.pemasok_id > 0)
    .map((a) => ({
      pemasok_id: a.pemasok_id as number,
      utang_id: a.utang_id,
      debit: fromCents(toCents(a.jumlah_alokasi)),
      kredit: "0.00",
      saldo: fromCents(toCents(a.sisa_baru ?? "0")),
    }));

  return createJurnal(
    {
      tanggal_jurnal: params.tanggalPembayaran,
      deskripsi: `Pembayaran utang ${params.noPembayaran ?? `#${params.pembayaranId}`}`,
      jenis_sumber: "PEMBAYARAN",
      sumber_id: params.pembayaranId,
      details: [
        { akun_id: utangUsaha.akun_id, debit: totalAmount, kredit: "0.00" },
        { akun_id: kasBank.akun_id, debit: "0.00", kredit: totalAmount },
      ],
      buku_pembantu: bukuPembantu.length > 0 ? bukuPembantu : undefined,
    },
    params.actorId,
  );
}

/**
 * Memposting jurnal.
 *
 * Jurnal hanya dapat diposting jika:
 * - Masih berstatus Draft.
 * - Memiliki minimal dua detail.
 * - Total debit sama dengan total kredit.
 * - Semua akun masih tersedia.
 *
 * Buku besar dibuat berdasarkan setiap detail jurnal.
 */
export async function postJurnal(
  rawId: unknown,
  actorId: number,
) {
  const validatedActorId = requireActorId(actorId);
  const jurnalId = jurnalIdSchema.parse(rawId);

  const jurnal = await repository.findJurnalById(jurnalId);

  if (!jurnal) {
    throw new Error("Jurnal tidak ditemukan");
  }

  if (jurnal.status !== "Draft") {
    throw new Error("Hanya jurnal Draft yang dapat diposting");
  }

    if (jurnal.jenis_sumber === "TRANSAKSI_UTANG") {
    const bukuPembantu =
      await repository.findBukuPembantuByJurnal(jurnalId);

    if (bukuPembantu.length === 0) {
      throw new Error(
        "Jurnal transaksi utang harus memiliki buku pembantu sebelum diposting",
      );
    }
  }

  const details = await repository.findJurnalDetails(jurnalId);

  if (details.length < 2) {
    throw new Error("Jurnal harus memiliki minimal dua detail");
  }

  const accountIds = [
    ...new Set(details.map((detail) => detail.akun_id)),
  ];

  const accounts = await repository.findAkunByIds(accountIds);

  if (accounts.length !== accountIds.length) {
    throw new Error("Terdapat akun jurnal yang sudah tidak tersedia");
  }

  let totalDebit = ZERO;
  let totalCredit = ZERO;

  for (const detail of details) {
    const debit = toCents(detail.debit ?? "0");
    const credit = toCents(detail.kredit ?? "0");

    if (debit > ZERO && credit > ZERO) {
      throw new Error(
        `Detail jurnal ${detail.jurnal_detail_id} memiliki debit dan kredit sekaligus`,
      );
    }

    if (debit === ZERO && credit === ZERO) {
      throw new Error(
        `Detail jurnal ${detail.jurnal_detail_id} tidak memiliki nilai`,
      );
    }

    totalDebit += debit;
    totalCredit += credit;
  }

  if (totalDebit !== totalCredit) {
    throw new Error(
      "Jurnal tidak seimbang dan tidak dapat diposting",
    );
  }

  const postingDate = getTodayJakarta();
  const period = getPeriod(jurnal.tanggal_jurnal ?? postingDate);

  const bukuBesarRows: BukuBesarInsert[] = details.map((detail) => ({
    akun_id: detail.akun_id,
    jurnal_detail_id: detail.jurnal_detail_id,
    periode: period,
    debit: fromCents(toCents(detail.debit ?? "0")),
    kredit: fromCents(toCents(detail.kredit ?? "0")),
    saldo: fromCents(
      toCents(detail.debit ?? "0") -
      toCents(detail.kredit ?? "0"),
    ),
  }));

  await repository.createBukuBesar(bukuBesarRows);

  const posted = await repository.markJurnalPosted(
    jurnalId,
    validatedActorId,
    postingDate,
  );

  if (!posted) {
    try {
      await repository.deleteBukuBesarByDetailIds(
        details.map((detail) => detail.jurnal_detail_id),
      );
    } catch {
      throw new Error(
        "Jurnal gagal diposting dan penghapusan data buku besar juga gagal. Periksa data sebelum mencoba kembali.",
      );
    }

    throw new Error(
      "Jurnal tidak berhasil diposting karena statusnya telah berubah",
    );
  }

  return getJurnalById(jurnalId);
}