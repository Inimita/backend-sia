/**
 * Core Bridge #2: Money Bridge (`money.bridge.js`)
 * Konversi deterministik berbasis string & BigInt antara:
 * - Transport JSON API: IDR minor units integer (100 = Rp1)
 * - Database PostgreSQL: NUMERIC(18, 2) string (mis. "50000000.00")
 *
 * DILARANG menggunakan aritmetika floating-point Number() untuk nominal uang.
 */

import { z } from "zod";
import { unprocessableError } from "../lib/errors.js";

/** Maksimum absolut NUMERIC(18,2) dalam minor units: 9_999_999_999_999_999.99 -> 18 digit */
export const MAX_NUMERIC_18_2_MINOR = 999999999999999999n;

/** Maksimum safe integer JSON di JavaScript: 9_007_199_254_740_991 (~Rp90,07 triliun) */
export const MAX_JSON_SAFE_MINOR_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
export const MAX_JSON_SAFE_MINOR = Number.MAX_SAFE_INTEGER;

const INTEGER_STRING_REGEX = /^-?\d+$/;
const NUMERIC_18_2_REGEX = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;
const PERCENT_RATE_REGEX = /^(\d+)(?:\.(\d{1,2}))?$/;

/**
 * Mengonversi input minor units (integer number / bigint / integer string) ke BigInt tervalidasi.
 * @param {number | bigint | string} minorUnits
 * @param {string} [fieldName]
 * @returns {bigint}
 */
export function toMinorBigInt(minorUnits, fieldName = "amount") {
  /** @type {bigint} */
  let valueBig;

  if (typeof minorUnits === "bigint") {
    valueBig = minorUnits;
  } else if (typeof minorUnits === "number") {
    if (!Number.isSafeInteger(minorUnits)) {
      throw unprocessableError(
        `${fieldName} harus berupa safe integer IDR minor units (tanpa desimal).`,
        "INVALID_MONEY_VALUE",
        { [fieldName]: [`${fieldName} harus berupa bilangan bulat aman (IDR minor units).`] },
      );
    }
    valueBig = BigInt(minorUnits);
  } else if (typeof minorUnits === "string") {
    const trimmed = minorUnits.trim();
    if (!INTEGER_STRING_REGEX.test(trimmed)) {
      throw unprocessableError(
        `${fieldName} harus berupa representasi integer IDR minor units.`,
        "INVALID_MONEY_VALUE",
        { [fieldName]: [`${fieldName} tidak valid.`] },
      );
    }
    valueBig = BigInt(trimmed);
  } else {
    throw unprocessableError(
      `${fieldName} wajib berupa integer IDR minor units.`,
      "INVALID_MONEY_VALUE",
      { [fieldName]: [`Tipe data ${fieldName} tidak valid.`] },
    );
  }

  const absBig = valueBig < 0n ? -valueBig : valueBig;
  if (absBig > MAX_NUMERIC_18_2_MINOR) {
    throw unprocessableError(
      `${fieldName} melebihi kapasitas maksimum NUMERIC(18,2).`,
      "MONEY_OVERFLOW",
      { [fieldName]: [`${fieldName} melebihi batas maksimum nominal.`] },
    );
  }

  return valueBig;
}

/**
 * Mengonversi BigInt minor units kembali ke safe integer JSON.
 * @param {bigint} minorBig
 * @param {string} [fieldName]
 * @returns {number}
 */
export function fromMinorBigIntToSafeInt(minorBig, fieldName = "amount") {
  const absBig = minorBig < 0n ? -minorBig : minorBig;
  if (absBig > MAX_JSON_SAFE_MINOR_BIGINT) {
    throw unprocessableError(
      `${fieldName} melebihi batas Number.MAX_SAFE_INTEGER untuk serialisasi JSON.`,
      "MONEY_OVERFLOW",
      { [fieldName]: [`${fieldName} terlalu besar untuk representasi integer JSON.`] },
    );
  }
  return Number(minorBig);
}

/**
 * Mengonversi IDR minor units (integer, 100 = Rp1) ke string NUMERIC(18,2) murni berbasis string.
 * Contoh: 5000000000 -> "50000000.00", 105 -> "1.05", 0 -> "0.00", -250 -> "-2.50"
 * @param {number | bigint | string} minorUnits
 * @param {string} [fieldName]
 * @returns {string}
 */
export function minorToNumericString(minorUnits, fieldName = "amount") {
  const valueBig = toMinorBigInt(minorUnits, fieldName);
  const isNegative = valueBig < 0n;
  const absDigits = (isNegative ? -valueBig : valueBig).toString().padStart(3, "0");
  const wholePart = absDigits.slice(0, -2);
  const fractionPart = absDigits.slice(-2);
  return `${isNegative ? "-" : ""}${wholePart}.${fractionPart}`;
}

/**
 * Mengonversi nilai kolom NUMERIC(18,2) dari DB (string atau angka eksak) ke BigInt minor units.
 * Contoh: "50000000.00" -> 5000000000n
 * @param {string | number | null | undefined} dbNumericValue
 * @param {string} [fieldName]
 * @returns {bigint}
 */
export function numericStringToMinorBigInt(dbNumericValue, fieldName = "amount") {
  if (dbNumericValue === null || dbNumericValue === undefined) {
    throw unprocessableError(
      `Nilai ${fieldName} dari database bernilai kosong.`,
      "INVALID_MONEY_VALUE",
      { [fieldName]: [`${fieldName} tidak boleh kosong.`] },
    );
  }

  const rawStr = String(dbNumericValue).trim();
  const match = NUMERIC_18_2_REGEX.exec(rawStr);
  if (!match) {
    throw unprocessableError(
      `Format NUMERIC(18,2) pada ${fieldName} tidak valid: "${rawStr}".`,
      "INVALID_MONEY_VALUE",
      { [fieldName]: [`Format nominal database tidak valid.`] },
    );
  }

  const sign = match[1];
  const wholePart = match[2];
  const fracPart = (match[3] ?? "").padEnd(2, "0");
  const combinedBig = BigInt(`${sign}${wholePart}${fracPart}`);

  const absBig = combinedBig < 0n ? -combinedBig : combinedBig;
  if (absBig > MAX_NUMERIC_18_2_MINOR) {
    throw unprocessableError(
      `Nilai ${fieldName} melebihi kapasitas NUMERIC(18,2).`,
      "MONEY_OVERFLOW",
      { [fieldName]: [`${fieldName} melebihi kapasitas NUMERIC(18,2).`] },
    );
  }

  return combinedBig;
}

/**
 * Mengonversi nilai kolom NUMERIC(18,2) DB ke safe integer IDR minor units untuk response JSON.
 * @param {string | number} dbNumericValue
 * @param {string} [fieldName]
 * @returns {number}
 */
export function numericStringToMinor(dbNumericValue, fieldName = "amount") {
  const minorBig = numericStringToMinorBigInt(dbNumericValue, fieldName);
  return fromMinorBigIntToSafeInt(minorBig, fieldName);
}

/**
 * Menjumlahkan daftar nominal minor units menggunakan BigInt tanpa floating-point.
 * @param {...(number | bigint)} amounts
 * @returns {number}
 */
export function addMinor(...amounts) {
  let sum = 0n;
  for (const item of amounts) {
    sum += toMinorBigInt(item);
  }
  return fromMinorBigIntToSafeInt(sum);
}

/**
 * Mengurangkan dua nominal minor units (a - b) menggunakan BigInt.
 * @param {number | bigint} leftMinor
 * @param {number | bigint} rightMinor
 * @returns {number}
 */
export function subMinor(leftMinor, rightMinor) {
  const diff = toMinorBigInt(leftMinor) - toMinorBigInt(rightMinor);
  return fromMinorBigIntToSafeInt(diff);
}

/**
 * Mengalikan harga satuan (minor units) dengan kuantitas integer positif menggunakan BigInt.
 * @param {number | bigint} unitPriceMinor
 * @param {number} quantity
 * @returns {number}
 */
export function mulQtyMinor(unitPriceMinor, quantity) {
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw unprocessableError(
      "Kuantitas perkalian harus berupa bilangan bulat non-negatif.",
      "INVALID_QUANTITY",
      { quantity: ["Kuantitas harus bilangan bulat >= 0."] },
    );
  }
  const total = toMinorBigInt(unitPriceMinor, "unitPrice") * BigInt(quantity);
  return fromMinorBigIntToSafeInt(total, "lineTotal");
}

/**
 * Menghitung persentase nominal (mis. diskon 5.25% atau PPN 11.00%) secara deterministik
 * dengan pembulatan half-up di ranah BigInt (tanpa floating-point).
 * @param {number | bigint} baseMinor
 * @param {string | number} ratePercent (0..100 dengan maks 2 desimal, mis. "11" atau "5.50")
 * @returns {number}
 */
export function percentMinorHalfUp(baseMinor, ratePercent) {
  const baseBig = toMinorBigInt(baseMinor, "baseAmount");
  if (baseBig < 0n) {
    throw unprocessableError(
      "Nominal dasar perhitungan persentase tidak boleh negatif.",
      "INVALID_MONEY_VALUE",
    );
  }

  const rateStr = String(ratePercent).trim();
  const match = PERCENT_RATE_REGEX.exec(rateStr);
  if (!match) {
    throw unprocessableError(
      `Format tarif persentase tidak valid: "${rateStr}".`,
      "INVALID_RATE_VALUE",
    );
  }

  // Konversi persen maks 2 desimal ke basis points (100% = 10000 bps)
  const bps = BigInt(`${match[1]}${(match[2] ?? "").padEnd(2, "0")}`);
  if (bps < 0n || bps > 10000n) {
    throw unprocessableError(
      "Tarif persentase harus berada di rentang 0 sampai 100.",
      "INVALID_RATE_VALUE",
    );
  }

  const calculated = (baseBig * bps + 5000n) / 10000n;
  return fromMinorBigIntToSafeInt(calculated);
}

/**
 * Helper pembuat skema Zod v4 untuk field uang dalam IDR minor units (integer).
 * @param {{ min?: number, max?: number, label?: string }} [options]
 */
export function createMinorUnitsSchema({
  min = 0,
  max = MAX_JSON_SAFE_MINOR,
  label = "Nominal",
} = {}) {
  return z
    .number({ error: `${label} wajib berupa angka integer IDR minor units (100 = Rp1).` })
    .int({ error: `${label} harus berupa bilangan bulat (IDR minor units, tanpa desimal).` })
    .min(min, { error: `${label} minimal bernilai ${min}.` })
    .max(max, { error: `${label} melebihi batas maksimum nominal aman.` });
}
