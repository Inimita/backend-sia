
import { z } from "zod";

import {
  createJurnalProduksi,
  createJurnalProduksiDetails,
  deleteJurnalProduksi,
  findAkunProduksiByIds,
  findAllJurnalProduksi,
  findJurnalProduksiById,
  findJurnalProduksiDetails,
} from "./jurnal.repository";

import type {
  JurnalProduksiCreateInput,
  JurnalProduksiDetailInsert,
  JurnalProduksiListOptions,
  NumericValue,
} from "./jurnal.types";

export class JurnalProduksiValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JurnalProduksiValidationError";
  }
}

function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [year, month, day] = value.split("-").map(Number);
  const isLeapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [
    31,
    isLeapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];

  return year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth[month - 1];
}

export const createJurnalProduksiSchema = z.object({
  tanggal_jurnal: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(isValidCalendarDate, "Tanggal jurnal tidak valid."),
  deskripsi: z.string().trim().min(1).max(500),
  jenis_sumber: z.enum([
    "PRODUKSI_PEMAKAIAN_BAHAN",
    "PRODUKSI_TKL",
    "PRODUKSI_BOP",
    "PRODUKSI_PENYELESAIAN",
    "PRODUKSI_KERUGIAN_ABNORMAL",
  ]),
  sumber_id: z.number().int().positive(),
  details: z.array(
    z.object({
      akun_id: z.number().int().positive(),
      debit: z.union([z.number(), z.string()]),
      kredit: z.union([z.number(), z.string()]),
    }),
  ).min(2),
});

function requireActorId(actorId: number): number {
  if (!Number.isInteger(actorId) || actorId <= 0) {
    throw new Error("ID pengguna tidak valid.");
  }

  return actorId;
}

function toCents(value: NumericValue): number {
  const rawValue = typeof value === "string" ? value.trim() : value.toString();
  const amount = Number(rawValue);

  if (!Number.isFinite(amount) || amount < 0) {
    throw new JurnalProduksiValidationError(
      "Nominal jurnal harus berupa angka tidak negatif.",
    );
  }

  if (amount > Number.MAX_SAFE_INTEGER / 100) {
    throw new JurnalProduksiValidationError("Nominal jurnal terlalu besar.");
  }

  const decimalParts = /^(\d+)(?:\.(\d{1,2}))?$/.exec(rawValue);

  if (!decimalParts) {
    throw new JurnalProduksiValidationError(
      "Nominal jurnal harus memiliki maksimal dua angka desimal.",
    );
  }

  const wholeAmount = Number(decimalParts[1]);
  if (!Number.isSafeInteger(wholeAmount)) {
    throw new JurnalProduksiValidationError("Nominal jurnal terlalu besar.");
  }

  const fraction = Number((decimalParts[2] ?? "").padEnd(2, "0"));
  const cents = wholeAmount * 100 + fraction;

  if (!Number.isSafeInteger(cents)) {
    throw new JurnalProduksiValidationError("Nominal jurnal terlalu besar.");
  }

  return cents;
}

function fromCents(value: number): string {
  return (value / 100).toFixed(2);
}

export async function listJurnalProduksi(
  options: JurnalProduksiListOptions,
) {
  return findAllJurnalProduksi(options);
}

export async function getJurnalProduksiById(id: number) {
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error("ID jurnal tidak valid.");
  }

  const jurnal = await findJurnalProduksiById(id);

  if (!jurnal) {
    throw new Error("Jurnal produksi tidak ditemukan.");
  }

  const details = await findJurnalProduksiDetails(id);

  return { ...jurnal, details };
}

export async function createDraftJurnalProduksi(
  input: JurnalProduksiCreateInput,
  actorId: number,
) {
  const actor = requireActorId(actorId);
  const parsed = createJurnalProduksiSchema.safeParse(input);

  if (!parsed.success) {
    throw parsed.error;
  }

  const detailInputs = parsed.data.details;

  const accountIds = [...new Set(detailInputs.map((item) => item.akun_id))];
  const accounts = await findAkunProduksiByIds(accountIds);

  if (accounts.length !== accountIds.length) {
    throw new JurnalProduksiValidationError(
      "Terdapat akun jurnal yang tidak ditemukan.",
    );
  }

  let totalDebit = 0;
  let totalKredit = 0;

  const details: Omit<JurnalProduksiDetailInsert, "jurnal_id">[] =
    detailInputs.map((item) => {
      const debit = toCents(item.debit);
      const kredit = toCents(item.kredit);

      if ((debit > 0 && kredit > 0) || (debit === 0 && kredit === 0)) {
        throw new JurnalProduksiValidationError(
          "Setiap detail harus memiliki debit atau kredit, bukan keduanya.",
        );
      }

      totalDebit += debit;
      totalKredit += kredit;

      if (
        !Number.isSafeInteger(totalDebit) ||
        !Number.isSafeInteger(totalKredit)
      ) {
        throw new JurnalProduksiValidationError(
          "Total nominal jurnal terlalu besar.",
        );
      }

      return {
        akun_id: item.akun_id,
        debit: fromCents(debit),
        kredit: fromCents(kredit),
      };
    });

  if (totalDebit !== totalKredit) {
    throw new JurnalProduksiValidationError(
      "Total debit dan kredit jurnal tidak seimbang.",
    );
  }

  const jurnal = await createJurnalProduksi({
    tanggal_jurnal: parsed.data.tanggal_jurnal,
    deskripsi: parsed.data.deskripsi,
    jenis_sumber: parsed.data.jenis_sumber,
    sumber_id: parsed.data.sumber_id,
    dibuat_oleh: actor,
  });

  try {
    await createJurnalProduksiDetails(
      details.map((detail) => ({
        ...detail,
        jurnal_id: jurnal.jurnal_id,
      })),
    );
  } catch (error) {
    try {
      await deleteJurnalProduksi(jurnal.jurnal_id);
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "Penyimpanan detail jurnal gagal dan jurnal Draft tidak berhasil dibersihkan.",
      );
    }

    throw error;
  }

  return getJurnalProduksiById(jurnal.jurnal_id);
}
