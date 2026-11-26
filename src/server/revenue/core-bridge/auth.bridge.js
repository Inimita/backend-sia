/**
 * Core Bridge #1: Auth & Authorization Bridge (`auth.bridge.js`)
 * Mengelola verifikasi actor server-side, pengecekan status aktif,
 * penugasan siklus `pendapatan`, kecocokan `duty`, invariant `notCreator`,
 * serta wrapper guard untuk Next.js App Router Route Handlers.
 *
 * Saat `REVENUE_USE_CORE_STUBS="true"`, actor dibaca dari header HTTP dev
 * (TIDAK PERNAH dari request body atau query string).
 */

import {
  forbiddenError,
  serviceUnavailableError,
  sodViolationError,
  unauthenticatedError,
} from "../lib/errors.js";
import { errorResponse } from "../lib/http.js";
import { withIdempotency } from "./idempotency.bridge.js";

export const REVENUE_CYCLE_ID = "pendapatan";

export const ROLES = Object.freeze({
  SYSTEM_ADMIN: "SYSTEM_ADMIN",
  OPERATIONS_STAFF: "OPERATIONS_STAFF",
  FINANCE_STAFF: "FINANCE_STAFF",
  HR_PAYROLL_STAFF: "HR_PAYROLL_STAFF",
  MANAGER_APPROVER: "MANAGER_APPROVER",
});

export const REVENUE_DUTIES = Object.freeze({
  CYCLE_READ: "cycle:read",
  REVENUE_READ: "revenue:read",
  CUSTOMERS_READ: "customers:read",
  CUSTOMERS_WRITE: "customers:write",
  CREDIT_MANAGE: "credit:manage",
  SALES_ORDERS_READ: "sales_orders:read",
  SALES_ORDERS_WRITE: "sales_orders:write",
  SALES_ORDERS_APPROVE: "sales_orders:approve",
  DISPATCHES_READ: "dispatches:read",
  DISPATCHES_WRITE: "dispatches:write",
  CUSTOMER_INVOICES_READ: "customer_invoices:read",
  CUSTOMER_INVOICES_WRITE: "customer_invoices:write",
  RECEIVABLES_READ: "receivables:read",
  RECEIPTS_INCOMING_READ: "receipts_incoming:read",
  RECEIPTS_INCOMING_WRITE: "receipts_incoming:write",
  RECEIPTS_INCOMING_VALIDATE: "receipts_incoming:validate",
  RETURNS_READ: "returns:read",
  RETURNS_WRITE: "returns:write",
  RETURNS_INSPECT: "returns:inspect",
  CREDIT_NOTES_WRITE: "credit_notes:write",
  WRITEOFFS_READ: "writeoffs:read",
  WRITEOFFS_RECOMMEND: "writeoffs:recommend",
  WRITEOFFS_APPROVE: "writeoffs:approve",
  RECONCILIATION_READ: "reconciliation:read",
  RECONCILIATION_WRITE: "reconciliation:write",
  RECONCILIATION_APPROVE: "reconciliation:approve",
});

/**
 * Matriks resmi Role -> Duty yang diizinkan pada siklus `pendapatan` (sesuai docs/BACKEND_CONTRACT.md).
 * SYSTEM_ADMIN tidak pernah otomatis mendapat hak operasional maupun approval bisnis.
 */
export const ROLE_ELIGIBLE_DUTIES = Object.freeze({
  [ROLES.OPERATIONS_STAFF]: Object.freeze([
    REVENUE_DUTIES.CYCLE_READ,
    REVENUE_DUTIES.CUSTOMERS_READ,
    REVENUE_DUTIES.CUSTOMERS_WRITE,
    REVENUE_DUTIES.SALES_ORDERS_READ,
    REVENUE_DUTIES.SALES_ORDERS_WRITE,
    REVENUE_DUTIES.DISPATCHES_READ,
    REVENUE_DUTIES.DISPATCHES_WRITE,
    REVENUE_DUTIES.RETURNS_READ,
    REVENUE_DUTIES.RETURNS_WRITE,
    REVENUE_DUTIES.RETURNS_INSPECT,
  ]),
  [ROLES.FINANCE_STAFF]: Object.freeze([
    REVENUE_DUTIES.CYCLE_READ,
    REVENUE_DUTIES.REVENUE_READ,
    REVENUE_DUTIES.CUSTOMER_INVOICES_READ,
    REVENUE_DUTIES.CUSTOMER_INVOICES_WRITE,
    REVENUE_DUTIES.RECEIVABLES_READ,
    REVENUE_DUTIES.RECEIPTS_INCOMING_READ,
    REVENUE_DUTIES.RECEIPTS_INCOMING_WRITE,
    REVENUE_DUTIES.RECEIPTS_INCOMING_VALIDATE,
    REVENUE_DUTIES.WRITEOFFS_READ,
    REVENUE_DUTIES.WRITEOFFS_RECOMMEND,
    REVENUE_DUTIES.RECONCILIATION_READ,
    REVENUE_DUTIES.RECONCILIATION_WRITE,
  ]),
  [ROLES.MANAGER_APPROVER]: Object.freeze([
    REVENUE_DUTIES.CYCLE_READ,
    REVENUE_DUTIES.REVENUE_READ,
    REVENUE_DUTIES.CREDIT_MANAGE,
    REVENUE_DUTIES.SALES_ORDERS_APPROVE,
    REVENUE_DUTIES.CREDIT_NOTES_WRITE,
    REVENUE_DUTIES.WRITEOFFS_APPROVE,
    RECONCILIATION_APPROVE_DUTY(),
  ]),
  [ROLES.HR_PAYROLL_STAFF]: Object.freeze([]),
  [ROLES.SYSTEM_ADMIN]: Object.freeze([]),
});

function RECONCILIATION_APPROVE_DUTY() {
  return REVENUE_DUTIES.RECONCILIATION_APPROVE;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isStubMode() {
  return process.env.REVENUE_USE_CORE_STUBS === "true";
}

function parseCsvHeader(rawHeader) {
  if (!rawHeader) return [];
  return rawHeader
    .split(",")
    .map((token) => token.trim())
    .filter(Boolean);
}

/**
 * Membaca mock actor dari header HTTP dev ketika `REVENUE_USE_CORE_STUBS="true"`.
 * Header yang didukung:
 * - `x-dev-user-id` (UUID wajib)
 * - `x-dev-role` (wajib salah satu dari 5 ROLES resmi)
 * - `x-dev-active` (opsional: "true" default, "false" untuk simulasi akun non-aktif)
 * - `x-dev-cycles` (opsional CSV: default "pendapatan" untuk role operasional siklus pendapatan)
 * - `x-dev-duties` (opsional CSV: jika diisi, tetap dibatasi hanya pada duty yang sah untuk role tsb)
 * @param {Request} request
 */
function resolveStubActorFromHeaders(request) {
  const rawUserId = request.headers.get("x-dev-user-id")?.trim() ?? "";
  const rawRole = request.headers.get("x-dev-role")?.trim() ?? "";

  if (!rawUserId || !rawRole) {
    throw unauthenticatedError(
      "Autentikasi gagal: sertakan header x-dev-user-id dan x-dev-role saat mode stub aktif.",
      "UNAUTHENTICATED",
    );
  }

  if (!UUID_REGEX.test(rawUserId)) {
    throw unauthenticatedError(
      "Format x-dev-user-id harus berupa UUID yang valid.",
      "INVALID_ACTOR_ID",
    );
  }

  if (!Object.prototype.hasOwnProperty.call(ROLES, rawRole)) {
    throw forbiddenError(
      `Role "${rawRole}" tidak valid. Gunakan salah satu dari 5 role resmi kontrak.`,
      "INVALID_ROLE",
    );
  }

  const rawActive = request.headers.get("x-dev-active")?.trim().toLowerCase();
  const active =
    rawActive === undefined || rawActive === ""
      ? true
      : rawActive === "true" || rawActive === "1";

  const eligibleDuties = ROLE_ELIGIBLE_DUTIES[rawRole] ?? [];

  const rawCyclesHeader = request.headers.get("x-dev-cycles");
  const cycles =
    rawCyclesHeader !== null
      ? parseCsvHeader(rawCyclesHeader)
      : eligibleDuties.length > 0
        ? [REVENUE_CYCLE_ID]
        : [];

  const rawDutiesHeader = request.headers.get("x-dev-duties");
  const requestedDuties =
    rawDutiesHeader !== null ? parseCsvHeader(rawDutiesHeader) : [...eligibleDuties];

  // Pastikan header dev tidak pernah bisa mengeskalasi duty di luar matriks resmi role
  const effectiveDuties = requestedDuties.filter((duty) =>
    eligibleDuties.includes(duty),
  );

  return Object.freeze({
    userId: rawUserId.toLowerCase(),
    role: rawRole,
    active,
    cycles: Object.freeze(cycles),
    duties: Object.freeze(effectiveDuties),
    isStub: true,
  });
}

/**
 * Mengambil konteks `actor` terverifikasi dari request server.
 * @param {Request} request
 */
export async function resolveActor(request) {
  if (isStubMode()) {
    return resolveStubActorFromHeaders(request);
  }

  // Titik sambung ke session Supabase + tabel Core app_users / cycle_assignments pada migrasi 019
  throw serviceUnavailableError(
    "Auth bridge Core belum disambungkan (aktifkan REVENUE_USE_CORE_STUBS=\"true\" saat pengembangan terisolasi).",
    "CORE_AUTH_BRIDGE_NOT_CONNECTED",
  );
}

/**
 * Mengecek apakah actor memiliki duty spesifik pada siklus `pendapatan`.
 * @param {{ active: boolean, role: string, cycles: readonly string[], duties: readonly string[] } | null | undefined} actor
 * @param {string} duty
 * @returns {boolean}
 */
export function hasDuty(actor, duty) {
  if (!actor || actor.active !== true) return false;
  if (!ROLES[actor.role] || actor.role === ROLES.SYSTEM_ADMIN) return false;
  if (!Array.isArray(actor.cycles) || !actor.cycles.includes(REVENUE_CYCLE_ID)) {
    return false;
  }

  const eligibleForRole = ROLE_ELIGIBLE_DUTIES[actor.role] ?? [];
  if (!eligibleForRole.includes(duty)) return false;

  return Array.isArray(actor.duties) && actor.duties.includes(duty);
}

/**
 * Memastikan actor memiliki duty tertentu; melempar 403 jika tidak terpenuhi.
 * @param {any} actor
 * @param {string} duty
 * @param {string} [customMessage]
 */
export function assertDuty(actor, duty, customMessage) {
  if (!hasDuty(actor, duty)) {
    throw forbiddenError(
      customMessage ||
        `Aksi ini membutuhkan duty "${duty}" pada siklus "${REVENUE_CYCLE_ID}".`,
      "DUTY_FORBIDDEN",
    );
  }
}

/**
 * Memvalidasi aturan otorisasi lengkap:
 * active === true AND role eligible AND cycle === 'pendapatan' AND exact duty match.
 * @param {any} actor
 * @param {{ duty?: string, anyOfDuties?: string[] }} [requirements]
 */
export function assertAuthorized(actor, { duty, anyOfDuties } = {}) {
  if (!actor) {
    throw unauthenticatedError();
  }

  if (actor.active !== true) {
    throw forbiddenError("Akun pengguna sedang tidak aktif.", "ACCOUNT_INACTIVE");
  }

  if (!ROLES[actor.role]) {
    throw forbiddenError("Role pengguna tidak dikenali.", "INVALID_ROLE");
  }

  if (actor.role === ROLES.SYSTEM_ADMIN) {
    throw forbiddenError(
      "SYSTEM_ADMIN hanya berwenang mengelola user & assignment, bukan transaksi atau approval bisnis pendapatan.",
      "SYSTEM_ADMIN_FORBIDDEN",
    );
  }

  if (!Array.isArray(actor.cycles) || !actor.cycles.includes(REVENUE_CYCLE_ID)) {
    throw forbiddenError(
      `Akun tidak memiliki penugasan aktif pada siklus "${REVENUE_CYCLE_ID}".`,
      "CYCLE_FORBIDDEN",
    );
  }

  const requiredCandidates = duty
    ? [duty]
    : Array.isArray(anyOfDuties)
      ? anyOfDuties
      : [];

  if (requiredCandidates.length > 0) {
    const matched = requiredCandidates.some((candidate) => hasDuty(actor, candidate));
    if (!matched) {
      throw forbiddenError(
        `Aksi ditolak: membutuhkan salah satu duty [${requiredCandidates.join(", ")}] pada siklus "${REVENUE_CYCLE_ID}".`,
        "DUTY_FORBIDDEN",
      );
    }
  }
}

/**
 * Invariant Non-Negotiable #1 (`notCreator`):
 * Pembuat dokumen dilarang menyetujui atau memvalidasi dokumennya sendiri (403 SOD_VIOLATION).
 * @param {{ userId: string }} actor
 * @param {string | null | undefined} creatorUserId
 * @param {string} [documentLabel]
 */
export function assertNotCreator(actor, creatorUserId, documentLabel = "dokumen") {
  if (!actor?.userId || !creatorUserId) {
    throw sodViolationError(
      `Tidak dapat memverifikasi Separation of Duties karena identitas pembuat ${documentLabel} tidak lengkap.`,
    );
  }

  if (actor.userId.toLowerCase() === String(creatorUserId).trim().toLowerCase()) {
    throw sodViolationError(
      `Pelanggaran Separation of Duties: pembuat ${documentLabel} tidak boleh menyetujui atau memvalidasi ${documentLabel} yang sama.`,
    );
  }
}

/**
 * Wrapper Higher-Order Function untuk Next.js App Router Route Handlers.
 * Menangani autentikasi, otorisasi duty `pendapatan`, resolusi async `params` (Next.js 16),
 * opsional `Idempotency-Key`, dan pemformatan error terpusat.
 *
 * @param {{
 *   duty?: string,
 *   anyOfDuties?: string[],
 *   requireIdempotency?: boolean
 * }} options
 * @param {(
 *   request: Request,
 *   ctx: {
 *     actor: { userId: string, role: string, active: boolean, cycles: readonly string[], duties: readonly string[], isStub: boolean },
 *     params: Record<string, string>,
 *     idempotencyKey: string | null
 *   }
 * ) => Promise<Response>} handler
 */
export function withRevenueAuth(options, handler) {
  return async function revenueRouteHandler(request, routeContext) {
    try {
      const actor = await resolveActor(request);
      assertAuthorized(actor, {
        duty: options?.duty,
        anyOfDuties: options?.anyOfDuties,
      });

      const resolvedParams = routeContext?.params ? await routeContext.params : {};

      if (options?.requireIdempotency) {
        return await withIdempotency(
          { request, actor, required: true },
          (idempotencyKey) =>
            handler(request, {
              actor,
              params: resolvedParams,
              idempotencyKey,
            }),
        );
      }

      return await handler(request, {
        actor,
        params: resolvedParams,
        idempotencyKey: null,
      });
    } catch (error) {
      return errorResponse(error);
    }
  };
}
