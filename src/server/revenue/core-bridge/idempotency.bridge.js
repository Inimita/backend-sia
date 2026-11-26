/**
 * Core Bridge #3: Idempotency Bridge (`idempotency.bridge.js`)
 * Validasi & penyimpanan header `Idempotency-Key` untuk seluruh mutasi finansial.
 * Menggunakan in-memory Map saat `REVENUE_USE_CORE_STUBS="true"`.
 */

import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import {
  conflictError,
  serviceUnavailableError,
  unprocessableError,
} from "../lib/errors.js";
import { readRawRequestBody } from "../lib/http.js";

const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{8,128}$/;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000; // 24 jam

function isStubMode() {
  return process.env.REVENUE_USE_CORE_STUBS === "true";
}

/**
 * @returns {Map<string, {
 *   status: "IN_PROGRESS" | "COMPLETED",
 *   payloadHash: string,
 *   httpStatus?: number,
 *   responseBody?: unknown,
 *   expiresAt: number
 * }>}
 */
function getIdempotencyStubStore() {
  if (!globalThis.__revenueIdempotencyStore) {
    globalThis.__revenueIdempotencyStore = new Map();
  }
  return globalThis.__revenueIdempotencyStore;
}

function purgeExpiredEntries(store, nowMs) {
  for (const [key, entry] of store.entries()) {
    if (entry.expiresAt <= nowMs) {
      store.delete(key);
    }
  }
}

/**
 * Mengekstrak & memvalidasi header `Idempotency-Key`.
 * @param {Request} request
 * @param {{ required?: boolean }} [options]
 * @returns {string | null}
 */
export function extractIdempotencyKey(request, { required = true } = {}) {
  const rawHeader = request.headers.get("idempotency-key");
  const trimmed = rawHeader ? rawHeader.trim() : "";

  if (!trimmed) {
    if (required) {
      throw unprocessableError(
        "Header Idempotency-Key wajib disertakan untuk transaksi finansial ini.",
        "IDEMPOTENCY_KEY_REQUIRED",
        {
          "Idempotency-Key": [
            "Header Idempotency-Key wajib diisi (8-128 karakter alfanumerik, titik, garis bawah, titik dua, atau tanda hubung).",
          ],
        },
      );
    }
    return null;
  }

  if (!IDEMPOTENCY_KEY_REGEX.test(trimmed)) {
    throw unprocessableError(
      "Format header Idempotency-Key tidak valid.",
      "INVALID_IDEMPOTENCY_KEY",
      {
        "Idempotency-Key": [
          "Idempotency-Key harus sepanjang 8-128 karakter dan hanya memuat [A-Za-z0-9._:-].",
        ],
      },
    );
  }

  return trimmed;
}

/**
 * Membungkus eksekusi handler mutasi dengan proteksi idempotency (in-flight lock + payload hash + replay).
 * @param {{
 *   request: Request,
 *   actor: { userId: string },
 *   required?: boolean
 * }} context
 * @param {(idempotencyKey: string | null) => Promise<Response>} executeHandler
 * @returns {Promise<Response>}
 */
export async function withIdempotency(
  { request, actor, required = true },
  executeHandler,
) {
  const idempotencyKey = extractIdempotencyKey(request, { required });
  if (!idempotencyKey) {
    return executeHandler(null);
  }

  if (!isStubMode()) {
    throw serviceUnavailableError(
      "Idempotency bridge Core belum disambungkan (aktifkan REVENUE_USE_CORE_STUBS=\"true\" saat mode isolasi).",
      "CORE_IDEMPOTENCY_BRIDGE_NOT_CONNECTED",
    );
  }

  const rawBody = await readRawRequestBody(request);
  const payloadHash = createHash("sha256").update(rawBody, "utf8").digest("hex");
  const pathname = new URL(request.url).pathname;
  const scopedKey = `${actor.userId}:${request.method.toUpperCase()}:${pathname}:${idempotencyKey}`;

  const store = getIdempotencyStubStore();
  const nowMs = Date.now();
  purgeExpiredEntries(store, nowMs);

  const existing = store.get(scopedKey);
  if (existing && existing.expiresAt > nowMs) {
    if (existing.payloadHash !== payloadHash) {
      throw unprocessableError(
        "Idempotency-Key yang sama tidak boleh digunakan kembali dengan isi request body yang berbeda.",
        "IDEMPOTENCY_PAYLOAD_MISMATCH",
        {
          "Idempotency-Key": [
            "Payload request berbeda dari transaksi sebelumnya dengan Idempotency-Key ini.",
          ],
        },
      );
    }

    if (existing.status === "IN_PROGRESS") {
      throw conflictError(
        "Permintaan dengan Idempotency-Key ini sedang diproses. Hindari pengiriman ganda secara bersamaan.",
        "IDEMPOTENCY_IN_PROGRESS",
      );
    }

    if (existing.status === "COMPLETED") {
      return NextResponse.json(existing.responseBody, {
        status: existing.httpStatus ?? 200,
        headers: {
          "X-Idempotent-Replayed": "true",
        },
      });
    }
  }

  store.set(scopedKey, {
    status: "IN_PROGRESS",
    payloadHash,
    expiresAt: nowMs + DEFAULT_TTL_MS,
  });

  try {
    const response = await executeHandler(idempotencyKey);

    if (response.status >= 200 && response.status < 300) {
      const responseBody = await response.clone().json();
      store.set(scopedKey, {
        status: "COMPLETED",
        payloadHash,
        httpStatus: response.status,
        responseBody,
        expiresAt: Date.now() + DEFAULT_TTL_MS,
      });
    } else {
      store.delete(scopedKey);
    }

    return response;
  } catch (error) {
    store.delete(scopedKey);
    throw error;
  }
}
