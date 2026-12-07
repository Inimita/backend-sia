/**
 * Core Bridge #1: Auth & Authorization Bridge (`auth.bridge.js`)
 * Mengelola verifikasi actor server-side, pengecekan status aktif,
 * penugasan siklus `pendapatan`, kecocokan 9 duty resmi kontrak frontend/backend,
 * invariant `notCreator`, injeksi CORS terisolasi, serta wrapper guard Next.js Route Handler.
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
import { applyCorsHeaders, errorResponse } from "../lib/http.js";
import { withIdempotency } from "./idempotency.bridge.js";

export const REVENUE_CYCLE_ID = "pendapatan";

export const ROLES = Object.freeze({
  SYSTEM_ADMIN: "SYSTEM_ADMIN",
  OPERATIONS_STAFF: "OPERATIONS_STAFF",
  FINANCE_STAFF: "FINANCE_STAFF",
  HR_PAYROLL_STAFF: "HR_PAYROLL_STAFF",
  MANAGER_APPROVER: "MANAGER_APPROVER",
});

/**
 * 9 Duty resmi siklus `pendapatan` (sinkron dengan `BACKEND_HANDOFF.md` & `permissions.ts` Frontend).
 */
export const REVENUE_DUTIES = Object.freeze({
  CYCLE_READ: "cycle:read",
  SALES_ORDERS_WRITE: "sales_orders:write",
  STOCK_VERIFY: "stock:verify",
  DISPATCHES_WRITE: "dispatches:write",
  SALES_ORDERS_APPROVE: "sales_orders:approve",
  CUSTOMER_INVOICES_WRITE: "customer_invoices:write",
  RECEIPTS_INCOMING_WRITE: "receipts_incoming:write",
  RECONCILIATION_WRITE: "reconciliation:write",
  AGING_APPROVE: "aging:approve",
});

/**
 * Katalog terpusat duty siklus `pendapatan` beserta daftar role yang sah memegangnya.
 */
export const DUTY_CATALOG = Object.freeze([
  Object.freeze({
    code: REVENUE_DUTIES.CYCLE_READ,
    eligibleRoles: Object.freeze([
      ROLES.OPERATIONS_STAFF,
      ROLES.FINANCE_STAFF,
      ROLES.MANAGER_APPROVER,
    ]),
  }),
  Object.freeze({
    code: REVENUE_DUTIES.SALES_ORDERS_WRITE,
    eligibleRoles: Object.freeze([ROLES.OPERATIONS_STAFF]),
  }),
  Object.freeze({
    code: REVENUE_DUTIES.STOCK_VERIFY,
    eligibleRoles: Object.freeze([ROLES.OPERATIONS_STAFF]),
  }),
  Object.freeze({
    code: REVENUE_DUTIES.DISPATCHES_WRITE,
    eligibleRoles: Object.freeze([ROLES.OPERATIONS_STAFF]),
  }),
  Object.freeze({
    code: REVENUE_DUTIES.SALES_ORDERS_APPROVE,
    eligibleRoles: Object.freeze([
      ROLES.FINANCE_STAFF,
      ROLES.MANAGER_APPROVER,
    ]),
  }),
  Object.freeze({
    code: REVENUE_DUTIES.CUSTOMER_INVOICES_WRITE,
    eligibleRoles: Object.freeze([ROLES.FINANCE_STAFF]),
  }),
  Object.freeze({
    code: REVENUE_DUTIES.RECEIPTS_INCOMING_WRITE,
    eligibleRoles: Object.freeze([ROLES.FINANCE_STAFF]),
  }),
  Object.freeze({
    code: REVENUE_DUTIES.RECONCILIATION_WRITE,
    eligibleRoles: Object.freeze([ROLES.FINANCE_STAFF]),
  }),
  Object.freeze({
    code: REVENUE_DUTIES.AGING_APPROVE,
    eligibleRoles: Object.freeze([ROLES.MANAGER_APPROVER]),
  }),
]);

function buildRoleEligibleDutiesMap() {
  /** @type {Record<string, string[]>} */
  const map = {
    [ROLES.OPERATIONS_STAFF]: [],
    [ROLES.FINANCE_STAFF]: [],
    [ROLES.MANAGER_APPROVER]: [],
    [ROLES.HR_PAYROLL_STAFF]: [],
    [ROLES.SYSTEM_ADMIN]: [],
  };

  for (const entry of DUTY_CATALOG) {
    for (const role of entry.eligibleRoles) {
      map[role].push(entry.code);
    }
  }

  return Object.freeze({
    [ROLES.OPERATIONS_STAFF]: Object.freeze(map[ROLES.OPERATIONS_STAFF]),
    [ROLES.FINANCE_STAFF]: Object.freeze(map[ROLES.FINANCE_STAFF]),
    [ROLES.MANAGER_APPROVER]: Object.freeze(map[ROLES.MANAGER_APPROVER]),
    [ROLES.HR_PAYROLL_STAFF]: Object.freeze([]),
    [ROLES.SYSTEM_ADMIN]: Object.freeze([]),
  });
}

/**
 * Matriks resmi Role -> Duty yang diizinkan pada siklus `pendapatan`.
 * SYSTEM_ADMIN tidak memiliki business duty default dan ditolak 403 pada endpoint bisnis.
 */
export const ROLE_ELIGIBLE_DUTIES = buildRoleEligibleDutiesMap();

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
    rawDutiesHeader !== null
      ? parseCsvHeader(rawDutiesHeader)
      : [...eligibleDuties];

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
    const matched = requiredCandidates.some((candidate) =>
      hasDuty(actor, candidate),
    );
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
 * Menjamin seluruh response (2xx, replay Idempotency-Key, maupun error 4xx/5xx)
 * memiliki header CORS dinamis sesuai `REVENUE_ALLOWED_ORIGINS`.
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

      const response = options?.requireIdempotency
        ? await withIdempotency(
            { request, actor, required: true },
            (idempotencyKey) =>
              handler(request, {
                actor,
                params: resolvedParams,
                idempotencyKey,
              }),
          )
        : await handler(request, {
            actor,
            params: resolvedParams,
            idempotencyKey: null,
          });

      return applyCorsHeaders(request, response);
    } catch (error) {
      return applyCorsHeaders(request, errorResponse(error));
    }
  };
}
