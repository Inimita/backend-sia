/**
 * Core Bridge #5: Journal GL Bridge (`journal.bridge.js`)
 * Invariant Non-Negotiable (#5 & #6 AGENTS.md):
 * - Jurnal GL wajib seimbang (total debit === total credit > 0) dan minimal 2 baris.
 * - Tidak ada edit nominal atau hard DELETE; koreksi wajib melalui jurnal reversal.
 */

import { isValidBusinessDate } from "../lib/dates.js";
import {
  conflictError,
  notFoundError,
  serviceUnavailableError,
  unprocessableError,
} from "../lib/errors.js";
import { fromMinorBigIntToSafeInt, toMinorBigInt } from "./money.bridge.js";

function isStubMode() {
  return process.env.REVENUE_USE_CORE_STUBS === "true";
}

function assertStubModeConnected() {
  if (!isStubMode()) {
    throw serviceUnavailableError(
      "Journal bridge Core belum disambungkan (aktifkan REVENUE_USE_CORE_STUBS=\"true\" saat mode isolasi).",
      "CORE_JOURNAL_BRIDGE_NOT_CONNECTED",
    );
  }
}

function getJournalStubState() {
  if (!globalThis.__revenueJournalStubState) {
    globalThis.__revenueJournalStubState = {
      nextJournalId: 1,
      /** @type {Map<number, any>} */
      journals: new Map(),
    };
  }
  return globalThis.__revenueJournalStubState;
}

/**
 * Memvalidasi struktur & keseimbangan baris jurnal double-entry menggunakan BigInt.
 * @param {Array<{ accountCode: string, description?: string, debitMinor?: number, creditMinor?: number }>} lines
 */
function validateBalancedLines(lines) {
  if (!Array.isArray(lines) || lines.length < 2) {
    throw unprocessableError(
      "Jurnal GL wajib memiliki minimal 2 baris entri.",
      "JOURNAL_MIN_LINES_REQUIRED",
      { lines: ["Minimal 2 baris jurnal diperlukan."] },
    );
  }

  let totalDebitBig = 0n;
  let totalCreditBig = 0n;

  const normalizedLines = lines.map((line, index) => {
    const accountCode =
      typeof line?.accountCode === "string" ? line.accountCode.trim() : "";
    if (!accountCode) {
      throw unprocessableError(
        `Baris jurnal ke-${index + 1} wajib memiliki accountCode.`,
        "INVALID_JOURNAL_LINE",
        { [`lines.${index}.accountCode`]: ["Kode akun wajib diisi."] },
      );
    }

    const debitBig = toMinorBigInt(line.debitMinor ?? 0, `lines.${index}.debitMinor`);
    const creditBig = toMinorBigInt(line.creditMinor ?? 0, `lines.${index}.creditMinor`);

    if (debitBig < 0n || creditBig < 0n) {
      throw unprocessableError(
        `Baris jurnal ke-${index + 1} tidak boleh bernilai negatif.`,
        "INVALID_JOURNAL_LINE",
      );
    }

    const hasDebit = debitBig > 0n;
    const hasCredit = creditBig > 0n;
    if (hasDebit === hasCredit) {
      throw unprocessableError(
        `Baris jurnal ke-${index + 1} harus mengisi tepat salah satu antara debitMinor > 0 atau creditMinor > 0.`,
        "INVALID_JOURNAL_LINE",
      );
    }

    totalDebitBig += debitBig;
    totalCreditBig += creditBig;

    return Object.freeze({
      lineNo: index + 1,
      accountCode,
      description: line.description ? String(line.description).trim() : null,
      debitMinor: fromMinorBigIntToSafeInt(debitBig, "debitMinor"),
      creditMinor: fromMinorBigIntToSafeInt(creditBig, "creditMinor"),
    });
  });

  if (totalDebitBig <= 0n || totalDebitBig !== totalCreditBig) {
    throw unprocessableError(
      `Jurnal GL tidak balance (debit: ${totalDebitBig.toString()}, credit: ${totalCreditBig.toString()}).`,
      "UNBALANCED_JOURNAL",
    );
  }

  return {
    normalizedLines: Object.freeze(normalizedLines),
    totalDebitMinor: fromMinorBigIntToSafeInt(totalDebitBig, "totalDebitMinor"),
    totalCreditMinor: fromMinorBigIntToSafeInt(totalCreditBig, "totalCreditMinor"),
  };
}

/**
 * Mem-posting jurnal buku besar (GL) baru yang seimbang.
 * @param {{
 *   referenceType: string,
 *   referenceId: string | number,
 *   referenceNumber?: string,
 *   journalDate: string,
 *   description: string,
 *   lines: Array<{ accountCode: string, description?: string, debitMinor?: number, creditMinor?: number }>,
 *   actor: { userId: string, role: string },
 *   idempotencyKey?: string | null
 * }} payload
 */
export async function postJournal({
  referenceType,
  referenceId,
  referenceNumber = null,
  journalDate,
  description,
  lines,
  actor,
  idempotencyKey = null,
}) {
  assertStubModeConnected();

  if (!actor?.userId) {
    throw unprocessableError("Actor wajib disertakan saat posting jurnal.", "ACTOR_REQUIRED");
  }
  if (!isValidBusinessDate(journalDate)) {
    throw unprocessableError(
      "journalDate harus berformat YYYY-MM-DD yang valid.",
      "INVALID_JOURNAL_DATE",
      { journalDate: ["Gunakan format tanggal YYYY-MM-DD."] },
    );
  }
  if (!referenceType || referenceId === undefined || referenceId === null) {
    throw unprocessableError(
      "referenceType dan referenceId wajib diisi saat posting jurnal.",
      "JOURNAL_REFERENCE_REQUIRED",
    );
  }

  const { normalizedLines, totalDebitMinor, totalCreditMinor } =
    validateBalancedLines(lines);

  const state = getJournalStubState();
  const journalId = state.nextJournalId++;
  const journalNumber = `JRN-REV-${String(journalId).padStart(6, "0")}`;

  const record = {
    journalId,
    journalNumber,
    cycle: "pendapatan",
    referenceType: String(referenceType),
    referenceId: String(referenceId),
    referenceNumber: referenceNumber ? String(referenceNumber) : null,
    journalDate,
    description: String(description ?? "").trim(),
    status: "POSTED",
    totalDebitMinor,
    totalCreditMinor,
    lines: normalizedLines,
    reversalOfJournalId: null,
    reversedByJournalId: null,
    postedBy: actor.userId,
    idempotencyKey,
    createdAt: new Date().toISOString(),
  };

  state.journals.set(journalId, record);
  return structuredClone(record);
}

/**
 * Membatalkan/mengoreksi jurnal yang sudah diposting dengan membuat jurnal pembalik (reversal).
 * @param {{
 *   originalJournalId: number,
 *   reversalDate: string,
 *   reason: string,
 *   actor: { userId: string, role: string },
 *   idempotencyKey?: string | null
 * }} payload
 */
export async function reverseJournal({
  originalJournalId,
  reversalDate,
  reason,
  actor,
  idempotencyKey = null,
}) {
  assertStubModeConnected();

  if (!reason || String(reason).trim().length < 3) {
    throw unprocessableError(
      "Alasan reversal jurnal minimal 3 karakter.",
      "REVERSAL_REASON_REQUIRED",
      { reason: ["Alasan reversal minimal 3 karakter."] },
    );
  }

  const state = getJournalStubState();
  const original = state.journals.get(Number(originalJournalId));
  if (!original) {
    throw notFoundError(
      `Jurnal #${originalJournalId} tidak ditemukan.`,
      "JOURNAL_NOT_FOUND",
    );
  }

  if (original.reversedByJournalId !== null) {
    throw conflictError(
      `Jurnal #${originalJournalId} sudah pernah di-reverse oleh jurnal #${original.reversedByJournalId}.`,
      "JOURNAL_ALREADY_REVERSED",
    );
  }

  const reversedLines = original.lines.map((line) => ({
    accountCode: line.accountCode,
    description: `Reversal: ${line.description ?? original.description}`,
    debitMinor: line.creditMinor,
    creditMinor: line.debitMinor,
  }));

  const reversalRecord = await postJournal({
    referenceType: `${original.referenceType}_REVERSAL`,
    referenceId: original.referenceId,
    referenceNumber: original.referenceNumber,
    journalDate: reversalDate,
    description: `REVERSAL ${original.journalNumber}: ${String(reason).trim()}`,
    lines: reversedLines,
    actor,
    idempotencyKey,
  });

  const savedReversal = state.journals.get(reversalRecord.journalId);
  savedReversal.reversalOfJournalId = original.journalId;
  original.reversedByJournalId = savedReversal.journalId;

  return structuredClone(savedReversal);
}

/**
 * Mengambil detail jurnal berdasarkan journalId.
 * @param {number} journalId
 */
export async function getJournalById(journalId) {
  assertStubModeConnected();
  const state = getJournalStubState();
  const found = state.journals.get(Number(journalId));
  return found ? structuredClone(found) : null;
}

/**
 * Mencari daftar jurnal berdasarkan referensi dokumen sumber.
 * @param {{ referenceType: string, referenceId: string | number }} ref
 */
export async function listJournalsByReference({ referenceType, referenceId }) {
  assertStubModeConnected();
  const state = getJournalStubState();
  const results = [];
  for (const journal of state.journals.values()) {
    if (
      journal.referenceType === referenceType &&
      journal.referenceId === String(referenceId)
    ) {
      results.push(structuredClone(journal));
    }
  }
  return results;
}
