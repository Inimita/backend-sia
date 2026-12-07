import * as repository from "./transaksi-utang.repository";

import {
  createTransaksiUtangSchema,
  listTransaksiUtangQuerySchema,
  transaksiUtangIdSchema,
} from "./transaksi-utang.schema";

import type {
  CreateTransaksiUtangInput,
  ListTransaksiUtangOptions,
  TransaksiUtangInsert,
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

/**
 * Daftar transaksi utang.
 */
export async function listTransaksiUtang(
  rawQuery: unknown = {},
) {
  const options = listTransaksiUtangQuerySchema.parse(rawQuery);

  return repository.findAll(
    options as ListTransaksiUtangOptions,
  );
}

/**
 * Detail transaksi utang beserta dokumen sumbernya.
 */
export async function getTransaksiUtangById(rawId: unknown) {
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

  return {
    ...utang,
    faktur,
    pesanan_pembelian: po,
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

  return getTransaksiUtangById(created.utang_id);
}