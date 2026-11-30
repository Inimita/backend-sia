import * as repository from "./faktur-pemasok.repository";

import {
  createFakturPemasokSchema,
  fakturPemasokIdSchema,
  listFakturPemasokQuerySchema,
  updateStatusPencocokanSchema,
} from "./faktur-pemasok.schema";

import type {
  CreateFakturPemasokInput,
  FakturPemasokInsert,
  ListFakturPemasokOptions,
  UpdateStatusPencocokanInput,
} from "./faktur-pemasok.types";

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

function normalizeInvoiceNumber(value: string): string {
  return value.trim();
}

/**
 * Mengambil daftar faktur pemasok.
 */
export async function listFakturPemasok(
  rawQuery: unknown = {},
) {
  const options = listFakturPemasokQuerySchema.parse(rawQuery);

  return repository.findAll(
    options as ListFakturPemasokOptions,
  );
}

/**
 * Mengambil faktur beserta informasi pemasok.
 */
export async function getFakturPemasokById(rawId: unknown) {
  const id = fakturPemasokIdSchema.parse(rawId);

  const faktur = await repository.findById(id);

  if (!faktur) {
    throw new Error("Faktur pemasok tidak ditemukan");
  }

  const pemasok = await repository.findPemasok(
    faktur.pemasok_id,
  );

  return {
    ...faktur,
    pemasok,
  };
}

/**
 * Mencatat faktur pemasok.
 *
 * Faktur baru selalu berstatus Menunggu Pencocokan.
 * Modul ini tidak menyatakan faktur sudah cocok dengan PO
 * atau penerimaan barang karena tabel faktur_pemasok
 * tidak memiliki relasi langsung ke kedua dokumen tersebut.
 */
export async function createFakturPemasok(
  rawInput: unknown,
  actorId: number,
) {
  const validatedActorId = requireActorId(actorId);

  const input = createFakturPemasokSchema.parse(
    rawInput,
  ) as CreateFakturPemasokInput;

  const supplier = await repository.findPemasok(
    input.pemasok_id,
  );

  if (!supplier) {
    throw new Error("Pemasok tidak ditemukan");
  }

  const supplierStatus = (
    supplier.status ?? ""
  ).trim().toLowerCase();

  if (
    [
      "nonaktif",
      "tidak aktif",
      "inactive",
      "non-active",
    ].includes(supplierStatus)
  ) {
    throw new Error(
      "Faktur tidak dapat dicatat untuk pemasok yang tidak aktif",
    );
  }

  const invoiceNumber = normalizeInvoiceNumber(
    input.nomor_faktur,
  );

  const duplicate =
    await repository.findBySupplierAndInvoiceNumber(
      input.pemasok_id,
      invoiceNumber,
    );

  if (duplicate) {
    throw new Error(
      "Nomor faktur tersebut sudah tercatat untuk pemasok ini",
    );
  }

  const subtotalCents = toCents(input.subtotal);
  const taxCents = toCents(input.jumlah_pajak);
  const totalCents = toCents(input.total_faktur);

  if (
    subtotalCents > MAX_MONEY_CENTS ||
    taxCents > MAX_MONEY_CENTS ||
    totalCents > MAX_MONEY_CENTS
  ) {
    throw new Error(
      "Nilai faktur melebihi batas NUMERIC(18,2)",
    );
  }

  if (subtotalCents + taxCents !== totalCents) {
    throw new Error(
      "Total faktur harus sama dengan subtotal ditambah pajak",
    );
  }

  const insertData: FakturPemasokInsert = {
    pemasok_id: input.pemasok_id,
    nomor_faktur: invoiceNumber,
    tanggal_faktur: input.tanggal_faktur,
    tanggal_jatuh_tempo: input.tanggal_jatuh_tempo,
    subtotal: fromCents(subtotalCents),
    jumlah_pajak: fromCents(taxCents),
    total_faktur: fromCents(totalCents),
    status_pencocokan: "Menunggu Pencocokan",
    alasan_penahanan: null,
    dicatat_oleh: validatedActorId,
  };

  const created = await repository.create(insertData);

  return {
    ...created,
    pemasok: supplier,
  };
}

/**
 * Menahan faktur jika ditemukan masalah pada pemeriksaan.
 *
 * Penentuan bahwa faktur cocok atau tidak cocok dengan PO
 * dan penerimaan barang dilakukan pada proses pencocokan utang,
 * bukan dengan mengubah status secara manual di modul ini.
 */
export async function holdFakturPemasok(
  rawId: unknown,
  rawInput: unknown,
) {
  const id = fakturPemasokIdSchema.parse(rawId);

  const input = updateStatusPencocokanSchema.parse(
    rawInput,
  ) as UpdateStatusPencocokanInput;

  const existing = await repository.findById(id);

  if (!existing) {
    throw new Error("Faktur pemasok tidak ditemukan");
  }

  if (
    existing.status_pencocokan !== "Menunggu Pencocokan"
  ) {
    throw new Error(
      "Hanya faktur yang menunggu pencocokan yang dapat ditahan",
    );
  }

  const updated = await repository.hold(
    id,
    input.alasan_penahanan,
  );

  if (!updated) {
    throw new Error(
      "Faktur gagal ditahan karena statusnya telah berubah",
    );
  }

  return updated;
}