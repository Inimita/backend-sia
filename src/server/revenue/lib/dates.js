/**
 * Utilitas Tanggal Bisnis (Asia/Jakarta YYYY-MM-DD) & Timestamp UTC ISO-8601
 */

import { z } from "zod";

export const JAKARTA_TIMEZONE = "Asia/Jakarta";
const ISO_DATE_ONLY_REGEX = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/**
 * Memvalidasi string tanggal kalender YYYY-MM-DD secara ketat (menolak 2026-02-30, dsb.).
 * @param {string} value
 */
export function isValidBusinessDate(value) {
  if (typeof value !== "string") return false;
  const match = ISO_DATE_ONLY_REGEX.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/**
 * Skema Zod v4 untuk field tanggal bisnis YYYY-MM-DD.
 * @param {string} label
 */
export function createBusinessDateSchema(label = "Tanggal") {
  return z
    .string({ error: `${label} wajib berupa string tanggal YYYY-MM-DD.` })
    .trim()
    .refine(isValidBusinessDate, {
      error: `${label} harus berformat YYYY-MM-DD yang valid.`,
    });
}

/**
 * Menghasilkan tanggal hari ini dalam kalender Asia/Jakarta (YYYY-MM-DD).
 * @param {Date} [now]
 */
export function getJakartaToday(now = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: JAKARTA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(now);
}

/**
 * Menambahkan sejumlah hari kalender ke string tanggal YYYY-MM-DD secara deterministik (UTC).
 * @param {string} isoDateOnly (YYYY-MM-DD)
 * @param {number} daysToAdd
 * @returns {string} YYYY-MM-DD
 */
export function addCalendarDays(isoDateOnly, daysToAdd) {
  const [year, month, day] = String(isoDateOnly).split("-").map(Number);
  const offsetDays = Number.isFinite(Number(daysToAdd))
    ? Math.trunc(Number(daysToAdd))
    : 0;
  const target = new Date(Date.UTC(year, month - 1, day + offsetDays));
  const yyyy = String(target.getUTCFullYear()).padStart(4, "0");
  const mm = String(target.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(target.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Menghitung selisih hari kalender bulat (`dateA - dateB`) berbasis UTC murni tanpa bias timezone.
 * Contoh: `diffCalendarDays("2026-12-10", "2026-12-09") === 1`.
 * @param {string} isoDateA (YYYY-MM-DD)
 * @param {string} isoDateB (YYYY-MM-DD)
 * @returns {number}
 */
export function diffCalendarDays(isoDateA, isoDateB) {
  const [yA, mA, dA] = String(isoDateA).split("-").map(Number);
  const [yB, mB, dB] = String(isoDateB).split("-").map(Number);
  const utcA = Date.UTC(yA, mA - 1, dA);
  const utcB = Date.UTC(yB, mB - 1, dB);
  return Math.round((utcA - utcB) / 86_400_000);
}

/**
 * Menormalisasi nilai timestamp DB menjadi string UTC ISO-8601.
 * @param {string | Date | null | undefined} value
 */
export function toUtcIsoTimestamp(value) {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return String(value);
  }
  return parsed.toISOString();
}
