/**
 * Helper Cursor Pagination Deterministik untuk Kontrak List { items, total, nextCursor }
 */

import { unprocessableError } from "./errors.js";

const POSITIVE_DIGITS_REGEX = /^\d+$/;
const MAX_POSTGRES_BIGINT = 9223372036854775807n;

/**
 * Mengenkode ID integer/BIGINT terakhir ke base64url cursor.
 * @param {string | number | bigint} lastId
 */
export function encodeCursor(lastId) {
  const payload = JSON.stringify({ id: String(lastId) });
  return Buffer.from(payload, "utf8").toString("base64url");
}

/**
 * Mendekode base64url cursor dan memvalidasi ID BIGINT positif di dalamnya.
 * @param {string | null | undefined} cursor
 * @returns {string | null} canonical positive integer string atau null jika tidak ada cursor
 */
export function decodeCursor(cursor) {
  if (cursor === undefined || cursor === null || cursor === "") {
    return null;
  }

  if (typeof cursor !== "string" || cursor.length > 256) {
    throw unprocessableError("Cursor paginasi tidak valid.", "VALIDATION_ERROR", {
      cursor: ["Format cursor tidak valid."],
    });
  }

  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const parsed = JSON.parse(raw);
    const idStr = typeof parsed?.id === "string" ? parsed.id : String(parsed?.id ?? "");

    if (!POSITIVE_DIGITS_REGEX.test(idStr)) {
      throw new Error("Cursor ID bukan digit positif");
    }

    const idBig = BigInt(idStr);
    if (idBig < 1n || idBig > MAX_POSTGRES_BIGINT) {
      throw new Error("Cursor ID di luar jangkauan BIGINT");
    }

    return idBig.toString();
  } catch {
    throw unprocessableError("Cursor paginasi tidak dapat dibaca.", "VALIDATION_ERROR", {
      cursor: ["Cursor paginasi rusak atau tidak valid."],
    });
  }
}

/**
 * Memotong hasil query (yang mengambil limit + 1 baris) menjadi { pageRows, nextCursor }.
 * @template T
 * @param {T[]} rows
 * @param {number} limit
 * @param {(row: T) => string | number | bigint} selectId
 */
export function sliceCursorPage(rows, limit, selectId) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const hasMore = safeRows.length > limit;
  const pageRows = hasMore ? safeRows.slice(0, limit) : safeRows;
  const nextCursor =
    hasMore && pageRows.length > 0
      ? encodeCursor(selectId(pageRows[pageRows.length - 1]))
      : null;

  return { pageRows, nextCursor };
}
