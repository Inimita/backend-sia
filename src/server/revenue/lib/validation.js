/**
 * Utilitas Validasi Zod v4 (`^4.6.7`) — Siklus Pendapatan
 * WAJIB menggunakan z.flattenError(result.error).fieldErrors sesuai AGENTS.md.
 */

import { z } from "zod";
import { unprocessableError } from "./errors.js";

const DIGITS_ONLY_REGEX = /^\d+$/;
const MAX_POSTGRES_BIGINT = 9223372036854775807n;

/**
 * Memvalidasi input terhadap skema Zod v4 dan melempar 422 VALIDATION_ERROR terstandar.
 * @template T
 * @param {z.ZodType<T>} schema
 * @param {unknown} input
 * @param {string} [defaultMessage]
 * @returns {T}
 */
export function validateWithSchema(
  schema,
  input,
  defaultMessage = "Validasi input gagal.",
) {
  const result = schema.safeParse(input);
  if (result.success) {
    return result.data;
  }

  const flattened = z.flattenError(result.error);
  /** @type {Record<string, string[]>} */
  const fieldErrors = { ...flattened.fieldErrors };

  if (flattened.formErrors.length > 0) {
    fieldErrors._form = flattened.formErrors;
  }

  const message = flattened.formErrors[0] || defaultMessage;
  throw unprocessableError(message, "VALIDATION_ERROR", fieldErrors);
}

/**
 * Memvalidasi path parameter ID sebagai positive integer string (`^\d+$`, >= 1, <= MAX BIGINT)
 * sebelum dikirim ke query PostgreSQL BIGINT.
 * @param {unknown} rawParam
 * @param {string} [paramName]
 * @returns {string} canonical positive integer string
 */
export function validateBigIntPathParam(rawParam, paramName = "id") {
  if (typeof rawParam !== "string" || !DIGITS_ONLY_REGEX.test(rawParam)) {
    throw unprocessableError(
      `Parameter ${paramName} harus berupa bilangan bulat positif.`,
      "VALIDATION_ERROR",
      {
        [paramName]: [`${paramName} harus berupa string angka bulat positif (0-9).`],
      },
    );
  }

  const numericValue = BigInt(rawParam);
  if (numericValue < 1n || numericValue > MAX_POSTGRES_BIGINT) {
    throw unprocessableError(
      `Parameter ${paramName} berada di luar batas nilai BIGINT positif.`,
      "VALIDATION_ERROR",
      {
        [paramName]: [`${paramName} harus bernilai minimal 1 dan dalam batas BIGINT.`],
      },
    );
  }

  return numericValue.toString();
}
