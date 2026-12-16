/**
 * Helper Standar HTTP Request, CORS Terisolasi, & Response — Siklus Pendapatan
 * Format List:  { items, total, nextCursor }
 * Format Error: { code, message, fieldErrors }
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { RevenueError, unprocessableError } from "./errors.js";

const DEFAULT_NON_PROD_ORIGINS = Object.freeze([
  "http://localhost:3000",
  "http://localhost:3001",
  "https://ultrajaya.vercel.app",
]);

export const CORS_ALLOW_METHODS = "GET, POST, PATCH, DELETE, OPTIONS";
export const CORS_ALLOW_HEADERS =
  "Content-Type, Authorization, Idempotency-Key, x-dev-user-id, x-dev-role, x-dev-active, x-dev-cycles, x-dev-duties";
export const CORS_EXPOSE_HEADERS = "X-Idempotent-Replayed";

/** @type {WeakMap<Request, Promise<string>>} */
const rawBodyCache = new WeakMap();

function normalizeOrigin(originValue) {
  return String(originValue).trim().replace(/\/+$/, "");
}

/**
 * Mengambil daftar origin yang diizinkan dari env `REVENUE_ALLOWED_ORIGINS`.
 * Pada lingkungan non-production, fallback ke localhost:3000, localhost:3001, dan ultrajaya.vercel.app.
 * @returns {Set<string>}
 */
export function getAllowedOrigins() {
  const rawEnv = process.env.REVENUE_ALLOWED_ORIGINS;
  if (typeof rawEnv === "string" && rawEnv.trim().length > 0) {
    const parsed = rawEnv
      .split(",")
      .map(normalizeOrigin)
      .filter(Boolean);
    return new Set(parsed);
  }

  if (process.env.NODE_ENV !== "production") {
    return new Set(DEFAULT_NON_PROD_ORIGINS);
  }

  return new Set();
}

/**
 * Menambahkan token header ke `Vary` secara aman tanpa menimpa nilai `Vary` bawaan Next.js.
 * @param {Headers} headers
 * @param {string} token
 */
export function appendVaryHeader(headers, token) {
  const existing = headers.get("Vary");
  if (!existing) {
    headers.set("Vary", token);
    return;
  }

  const existingTokens = existing
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);

  if (
    !existingTokens.includes("*") &&
    !existingTokens.includes(token.toLowerCase())
  ) {
    headers.set("Vary", `${existing}, ${token}`);
  }
}

/**
 * Menempelkan header CORS dinamis ke objek Response (baik 2xx, replay, maupun error 4xx/5xx).
 * @param {Request | null | undefined} request
 * @param {Response} response
 * @returns {Response}
 */
export function applyCorsHeaders(request, response) {
  let targetResponse = response;
  let headers = targetResponse.headers;

  try {
    appendVaryHeader(headers, "Origin");
  } catch {
    headers = new Headers(targetResponse.headers);
    targetResponse = new Response(targetResponse.body, {
      status: targetResponse.status,
      statusText: targetResponse.statusText,
      headers,
    });
    appendVaryHeader(headers, "Origin");
  }

  const rawOrigin = request?.headers?.get("origin");
  if (rawOrigin) {
    const normalizedOrigin = normalizeOrigin(rawOrigin);
    const allowedOrigins = getAllowedOrigins();
    if (allowedOrigins.has(normalizedOrigin)) {
      headers.set("Access-Control-Allow-Origin", normalizedOrigin);
      headers.set("Access-Control-Allow-Credentials", "true");
    }
  }

  headers.set("Access-Control-Allow-Methods", CORS_ALLOW_METHODS);
  headers.set("Access-Control-Allow-Headers", CORS_ALLOW_HEADERS);
  headers.set("Access-Control-Expose-Headers", CORS_EXPOSE_HEADERS);
  headers.set("Access-Control-Max-Age", "86400");

  return targetResponse;
}

/**
 * Handler standar untuk preflight `OPTIONS` (`204 No Content`) di seluruh Route Handler revenue.
 * @param {Request} request
 * @returns {Response}
 */
export function handleCorsPreflight(request) {
  const emptyResponse = new NextResponse(null, { status: 204 });
  return applyCorsHeaders(request, emptyResponse);
}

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
 * Mem-parsing JSON object opsional dari request body (mengembalikan `{}` jika body kosong).
 * Berguna untuk action endpoint seperti `verify-stock` yang boleh dipanggil dengan atau tanpa body JSON.
 * @param {Request} request
 * @returns {Promise<Record<string, unknown>>}
 */
export async function parseOptionalJsonBody(request) {
  const raw = await readRawRequestBody(request);
  if (!raw || !raw.trim()) {
    return {};
  }
  return parseJsonBody(request);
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
