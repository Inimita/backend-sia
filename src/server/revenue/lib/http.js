/**
 * Helper Standar HTTP Request & Response — Siklus Pendapatan
 * Format List:  { items, total, nextCursor }
 * Format Error: { code, message, fieldErrors }
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { RevenueError, unprocessableError } from "./errors.js";

/** @type {WeakMap<Request, Promise<string>>} */
const rawBodyCache = new WeakMap();

/**
 * Membaca raw body Request dengan memoization per Request instance
 * agar aman dibaca oleh idempotency.bridge.js sekaligus handler Route.
 * @param {Request} request
 * @returns {Promise<string>}
 */
export function readRawRequestBody(request) {
  let cachedPromise = rawBodyCache.get(request);
  if (!cachedPromise) {
    cachedPromise = request.text();
    rawBodyCache.set(request, cachedPromise);
  }
  return cachedPromise;
}

/**
 * Mem-parsing JSON object dari request body secara aman (menghasilkan 422 jika malformed).
 * @param {Request} request
 * @returns {Promise<Record<string, unknown>>}
 */
export async function parseJsonBody(request) {
  const raw = await readRawRequestBody(request);
  if (!raw || !raw.trim()) {
    throw unprocessableError(
      "Request body JSON tidak boleh kosong.",
      "INVALID_JSON_BODY",
      {},
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw unprocessableError(
      "Format JSON pada request body tidak valid.",
      "INVALID_JSON_BODY",
      {},
    );
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw unprocessableError(
      "Request body harus berupa objek JSON.",
      "INVALID_JSON_BODY",
      {},
    );
  }

  return /** @type {Record<string, unknown>} */ (parsed);
}

/**
 * Mengembalikan response sukses generik (single resource / hasil mutasi).
 * @param {unknown} data
 * @param {{ status?: number, headers?: HeadersInit }} [options]
 */
export function jsonResponse(data, { status = 200, headers } = {}) {
  return NextResponse.json(data, { status, headers });
}

/**
 * Mengembalikan response list standar { items, total, nextCursor }.
 * @param {{ items: unknown[], total: number, nextCursor?: string | null }} payload
 * @param {{ status?: number, headers?: HeadersInit }} [options]
 */
export function listResponse(
  { items, total, nextCursor = null },
  { status = 200, headers } = {},
) {
  return NextResponse.json(
    {
      items: Array.isArray(items) ? items : [],
      total: Number.isFinite(Number(total)) ? Number(total) : 0,
      nextCursor: nextCursor ?? null,
    },
    { status, headers },
  );
}

/**
 * Mengonversi error apa pun menjadi format kontrak { code, message, fieldErrors }.
 * @param {unknown} error
 * @param {{ headers?: HeadersInit }} [options]
 */
export function errorResponse(error, { headers } = {}) {
  if (error instanceof RevenueError) {
    return NextResponse.json(
      {
        code: error.code,
        message: error.message,
        fieldErrors: error.fieldErrors ?? {},
      },
      { status: error.status, headers },
    );
  }

  if (error instanceof z.ZodError) {
    const flattened = z.flattenError(error);
    const fieldErrors = { ...flattened.fieldErrors };
    if (flattened.formErrors.length > 0) {
      fieldErrors._form = flattened.formErrors;
    }
    return NextResponse.json(
      {
        code: "VALIDATION_ERROR",
        message: flattened.formErrors[0] || "Validasi input gagal.",
        fieldErrors,
      },
      { status: 422, headers },
    );
  }

  console.error("[revenue] Unhandled server error:", error);
  return NextResponse.json(
    {
      code: "INTERNAL_SERVER_ERROR",
      message: "Terjadi kesalahan internal pada server.",
      fieldErrors: {},
    },
    { status: 500, headers },
  );
}
