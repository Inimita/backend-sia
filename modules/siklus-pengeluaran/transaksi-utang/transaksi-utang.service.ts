import * as repository from "./transaksi-utang.repository";
import { createAutoJurnalForUtang } from "../akuntansi/akuntansi.service";

import {
  createTransaksiUtangSchema,
  listTransaksiUtangQuerySchema,
  transaksiUtangIdSchema,
} from "./transaksi-utang.schema";

import type {
  CreateTransaksiUtangInput,
  FakturUtangRecord,
  ListTransaksiUtangOptions,
  PemasokUtangRecord,
  PoUtangRecord,
  TransaksiUtangEnrichedRecord,
  TransaksiUtangInsert,
  TransaksiUtangListResult,
  TransaksiUtangRecord,
  TransaksiUtangWithDocuments,
} from "./transaksi-utang.types";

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

  return (
    BigInt(integerPart) * ONE_HUNDRED +
    BigInt(decimalPart.padEnd(2, "0"))
  );
}

function fromCents(value: bigint): string {
  if (value < ZERO || value > MAX_MONEY_CENTS) {
    throw new Error("Nilai uang melebihi batas NUMERIC(18,2)");
  }

  const integerPart = value / ONE_HUNDRED;
  const decimalPart = String(value % ONE_HUNDRED).padStart(2, "0");

  return `${integerPart.toString()}.${decimalPart}`;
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

function enrichUtangRecord(
  utang: TransaksiUtangRecord,
  faktur: FakturUtangRecord | null,
  po: PoUtangRecord | null,
  pemasok: PemasokUtangRecord | null,
): TransaksiUtangEnrichedRecord {
  const pemasokId = faktur?.pemasok_id ?? po?.pemasok_id ?? pemasok?.pemasok_id ?? null;

  return {
    ...utang,
    pemasok_id: pemasokId,
    kode_pemasok: pemasok?.kode_pemasok ?? null,
    nama_pemasok: pemasok?.nama_pemasok ?? null,
    nomor_faktur: faktur?.nomor_faktur ?? null,
    status_pencocokan: faktur?.status_pencocokan ?? null,
    no_po: po?.no_po ?? null,
    pemasok,
    faktur,
    pesanan_pembelian: po,
  };
}

/**
 * Daftar transaksi utang beserta ringkasan pemasok, faktur, dan PO.
 */
export async function listTransaksiUtang(
  rawQuery: unknown = {},
): Promise<TransaksiUtangListResult> {
  const options = listTransaksiUtangQuerySchema.parse(rawQuery);

  const result = await repository.findAll(
    options as ListTransaksiUtangOptions,
  );

  if (result.items.length === 0) {
    return {
      items: [],
      total: result.total,
      nextCursor: result.nextCursor,
    };
  }

  const fakturIds = [...new Set(result.items.map((item) => item.faktur_id))];
  const poIds = [...new Set(result.items.map((item) => item.po_id))];

  const [fakturs, pos] = await Promise.all([
    repository.findFakturByIds(fakturIds),
    repository.findPoByIds(poIds),
  ]);

  const fakturById = new Map(fakturs.map((f) => [f.faktur_id, f]));
  const poById = new Map(pos.map((p) => [p.po_id, p]));

  const pemasokIds = [
    ...new Set(
      [
        ...fakturs.map((f) => f.pemasok_id),
        ...pos.map((p) => p.pemasok_id),
      ].filter((id): id is number => Number.isInteger(id) && id > 0),
    ),
  ];

  const pemasoks = await repository.findPemasokByIds(pemasokIds);
  const pemasokById = new Map(pemasoks.map((s) => [s.pemasok_id, s]));

  const enrichedItems = result.items.map((utang) => {
    const faktur = fakturById.get(utang.faktur_id) ?? null;
    const po = poById.get(utang.po_id) ?? null;
    const pemasokId = faktur?.pemasok_id ?? po?.pemasok_id ?? null;
    const pemasok = pemasokId !== null ? (pemasokById.get(pemasokId) ?? null) : null;

    return enrichUtangRecord(utang, faktur, po, pemasok);
  });

  return {
    items: enrichedItems,
    total: result.total,
    nextCursor: result.nextCursor,
  };
}

/**
 * Detail transaksi utang beserta dokumen sumbernya.
 */
export async function getTransaksiUtangById(
  rawId: unknown,
): Promise<TransaksiUtangWithDocuments> {
  const id = transaksiUtangIdSchema.parse(rawId);

  const utang = await repository.findById(id);

  if (!utang) {
    throw new Error("Transaksi utang tidak ditemukan");
  }

  const [faktur, po, penerimaan] = await Promise.all([
    repository.findFaktur(utang.faktur_id),
    repository.findPo(utang.po_id),
    repository.findPenerimaan(utang.penerimaan_id),
  ]);

  const pemasokId = faktur?.pemasok_id ?? po?.pemasok_id ?? null;
  const pemasok = pemasokId !== null
    ? await repository.findPemasok(pemasokId)
    : null;

  return {
    ...enrichUtangRecord(utang, faktur, po, pemasok),
    penerimaan_barang: penerimaan,
  };
}

/**
 * Membuat transaksi utang berdasarkan tiga dokumen:
 * 1. Faktur pemasok
 * 2. Pesanan pembelian
 * 3. Penerimaan barang
 *
 * Validasi:
 * - Pemasok faktur harus sama dengan pemasok PO.
 * - Penerimaan harus berasal dari PO yang dipilih.
 * - PO harus sudah disetujui dan dikirim.
 * - Penerimaan harus sudah menjalani QC dan memiliki barang lolos.
 * - Faktur harus masih Menunggu Pencocokan.
 * - Satu faktur hanya boleh memiliki satu transaksi utang.
 *
 * Catatan:
 * SQL tidak memiliki tabel detail faktur, sehingga pencocokan
 * nominal per item tidak dapat dilakukan di service ini.
 */
export async function createTransaksiUtang(
  rawInput: unknown,
  actorId: number,
) {
  const validatedActorId = requireActorId(actorId);

  const input = createTransaksiUtangSchema.parse(
    rawInput,
  ) as CreateTransaksiUtangInput;

  const [faktur, po, penerimaan] = await Promise.all([
    repository.findFaktur(input.faktur_id),
    repository.findPo(input.po_id),
    repository.findPenerimaan(input.penerimaan_id),
  ]);

  if (!faktur) {
    throw new Error("Faktur pemasok tidak ditemukan");
  }

  if (!po) {
    throw new Error("Pesanan pembelian tidak ditemukan");
  }

  if (!penerimaan) {
    throw new Error("Penerimaan barang tidak ditemukan");
  }

  if (faktur.status_pencocokan !== "Menunggu Pencocokan") {
    throw new Error(
      "Faktur harus berstatus Menunggu Pencocokan dan tidak sedang ditahan",
    );
  }

  if (faktur.pemasok_id !== po.pemasok_id) {
    throw new Error(
      "Pemasok pada faktur tidak sama dengan pemasok pada PO",
    );
  }

  if (
    faktur.po_id !== null &&
    faktur.po_id !== undefined &&
    faktur.po_id !== po.po_id
  ) {
    throw new Error("Faktur tidak sesuai dengan PO yang dipilih");
  }

  if (po.status_persetujuan !== "Disetujui") {
    throw new Error("PO belum disetujui");
  }

  if (penerimaan.po_id !== po.po_id) {
    throw new Error(
      "Penerimaan barang tidak berasal dari PO yang dipilih",
    );
  }

  if (!["Lolos", "Sebagian Lolos"].includes(penerimaan.status_qc ?? "")) {
    throw new Error(
      "Penerimaan barang belum menyelesaikan QC atau tidak memiliki barang yang lolos",
    );
  }

  const invoiceTotal = toCents(faktur.total_faktur ?? "0");

  if (invoiceTotal <= ZERO) {
    throw new Error("Total faktur harus lebih besar dari nol");
  }

  if (invoiceTotal > MAX_MONEY_CENTS) {
    throw new Error("Total faktur melebihi batas NUMERIC(18,2)");
  }

  if (!faktur.tanggal_jatuh_tempo) {
    throw new Error("Tanggal jatuh tempo faktur belum tersedia");
  }

  const existingDebt = await repository.findByFakturId(
    faktur.faktur_id,
  );

  if (existingDebt) {
    throw new Error(
      "Faktur tersebut sudah memiliki transaksi utang",
    );
  }

  const insertData: TransaksiUtangInsert = {
    faktur_id: faktur.faktur_id,
    po_id: po.po_id,
    penerimaan_id: penerimaan.penerimaan_id,
    tanggal_utang:
      input.tanggal_utang ?? getTodayJakarta(),
    tanggal_jatuh_tempo: faktur.tanggal_jatuh_tempo,
    jumlah_utang: fromCents(invoiceTotal),
    jumlah_sisa: fromCents(invoiceTotal),
    status_utang: "Belum Dibayar",
    dicatat_oleh: validatedActorId,
  };

  const created = await repository.create(insertData);

  try {
    const marked = await repository.markFakturMatched(
      faktur.faktur_id,
    );

    if (!marked) {
      throw new Error(
        "Status faktur berubah saat transaksi utang dibuat",
      );
    }
  } catch (error) {
    try {
      await repository.deleteById(created.utang_id);
    } catch {
      throw new Error(
        `Transaksi utang ${created.utang_id} sudah dibuat, tetapi pembaruan status faktur dan proses pembersihan gagal. Periksa kedua dokumen sebelum mengulangi proses.`,
      );
    }

    throw error;
  }

  const createdUtang = await getTransaksiUtangById(created.utang_id);

  await createAutoJurnalForUtang({
    utangId: created.utang_id,
    tanggalJurnal: insertData.tanggal_utang,
    jumlahUtang: insertData.jumlah_utang,
    pemasokId: createdUtang.pemasok_id,
    nomorFaktur: createdUtang.nomor_faktur,
    namaPemasok: createdUtang.nama_pemasok,
    actorId: validatedActorId,
  });

  return createdUtang;
}