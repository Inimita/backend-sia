/**
 * Core Bridge #6: Audit Log Bridge (`audit.bridge.js`)
 * Pencatatan jejak audit bersifat append-only (tanpa operasi update/delete).
 */

import { randomUUID } from "node:crypto";
import { serviceUnavailableError, unprocessableError } from "../lib/errors.js";

const REVENUE_CYCLE_ID = "pendapatan";

function isStubMode() {
  return process.env.REVENUE_USE_CORE_STUBS === "true";
}

function getAuditStubStore() {
  if (!globalThis.__revenueAuditStubStore) {
    globalThis.__revenueAuditStubStore = [];
  }
  return globalThis.__revenueAuditStubStore;
}

/**
 * Membekukan objek secara rekursif agar entri audit di memori benar-benar immutable.
 * @template T
 * @param {T} value
 * @returns {T}
 */
function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze(/** @type {any} */ (value)[key]);
    }
  }
  return value;
}

/**
 * Mencatat entri baru ke audit_logs secara append-only.
 * @param {{
 *   actor: { userId: string, role: string },
 *   action: string,
 *   entityType: string,
 *   entityId: string | number,
 *   before?: unknown,
 *   after?: unknown,
 *   metadata?: Record<string, unknown>
 * }} entry
 */
export async function appendAuditLog({
  actor,
  action,
  entityType,
  entityId,
  before = null,
  after = null,
  metadata = {},
}) {
  if (!actor?.userId || !actor?.role) {
    throw unprocessableError(
      "Actor terverifikasi wajib disertakan untuk pencatatan audit log.",
      "AUDIT_ACTOR_REQUIRED",
    );
  }

  if (!action || !entityType || entityId === undefined || entityId === null) {
    throw unprocessableError(
      "Parameter action, entityType, dan entityId wajib diisi untuk audit log.",
      "AUDIT_METADATA_INCOMPLETE",
    );
  }

  const record = deepFreeze({
    auditId: randomUUID(),
    cycle: REVENUE_CYCLE_ID,
    actorUserId: actor.userId,
    actorRole: actor.role,
    action: String(action),
    entityType: String(entityType),
    entityId: String(entityId),
    before: before !== undefined ? structuredClone(before) : null,
    after: after !== undefined ? structuredClone(after) : null,
    metadata: metadata ? structuredClone(metadata) : {},
    occurredAt: new Date().toISOString(),
  });

  if (isStubMode()) {
    const store = getAuditStubStore();
    store.push(record);
    return record;
  }

  // Titik integrasi ke tabel/service Core audit_logs pada fase penyambungan migrasi 019
  throw serviceUnavailableError(
    "Audit bridge Core belum disambungkan (aktifkan REVENUE_USE_CORE_STUBS=\"true\" saat mode isolasi).",
    "CORE_AUDIT_BRIDGE_NOT_CONNECTED",
  );
}

/**
 * Membaca daftar audit log in-memory khusus verifikasi saat mode isolasi (`REVENUE_USE_CORE_STUBS="true"`).
 * @param {{ entityType?: string, entityId?: string | number, actorUserId?: string }} [filter]
 */
export function listStubAuditLogs(filter = {}) {
  if (!isStubMode()) {
    return [];
  }

  const store = getAuditStubStore();
  return store.filter((item) => {
    if (filter.entityType && item.entityType !== filter.entityType) return false;
    if (
      filter.entityId !== undefined &&
      item.entityId !== String(filter.entityId)
    ) {
      return false;
    }
    if (filter.actorUserId && item.actorUserId !== filter.actorUserId) {
      return false;
    }
    return true;
  });
}
