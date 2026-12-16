/**
 * Core Bridge #1: Auth & Authorization Bridge (`auth.bridge.js`)
 * Mengelola verifikasi actor server-side, pengecekan status aktif,
 * penugasan siklus `pendapatan`, kecocokan 9 duty resmi kontrak frontend/backend (`DUTY_CATALOG`),
 * invariant `notCreator`, injeksi CORS terisolasi, serta wrapper guard Next.js Route Handler.
 *
 * Saat `REVENUE_USE_CORE_STUBS="true"`, actor dibaca dari header HTTP dev
 * (TIDAK PERNAH dari request body atau query string).
 */

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getSupabaseAdmin } from "../infra/supabase-admin.js";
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
 * Katalog terpusat 9 duty siklus `pendapatan` beserta daftar role yang sah memegangnya.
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
 * SYSTEM_ADMIN dan HR_PAYROLL_STAFF tidak memiliki business duty pada siklus `pendapatan`.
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
 * Mengambil konteks `actor` terverifikasi dari session Supabase Auth + Core DB.
 * @param {Request} request
 */
async function resolveSupabaseActorFromRequest(request) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    throw serviceUnavailableError(
      "Konfigurasi Supabase Auth belum tersedia di server.",
      "SUPABASE_AUTH_ENV_MISSING",
    );
  }

  let authUser = null;
  const authHeader = request.headers.get("authorization");
  const bearerToken =
    authHeader && authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : null;

  if (bearerToken) {
    const supabaseAdmin = getSupabaseAdmin();
    const { data, error } = await supabaseAdmin.auth.getUser(bearerToken);
    if (!error && data?.user) {
      authUser = data.user;
    }
  } else {
    const cookieStore = await cookies();
    const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
            });
          } catch {
            // Abaikan bila dipanggil dalam konteks read-only.
          }
        },
      },
    });
    const { data, error } = await supabase.auth.getUser();
    if (!error && data?.user) {
      authUser = data.user;
    }
  }

  if (!authUser) {
    throw unauthenticatedError(
      "Unauthorized. Silakan login terlebih dahulu.",
      "UNAUTHENTICATED",
    );
  }

  const supabaseAdmin = getSupabaseAdmin();
  const { data: user, error: userError } = await supabaseAdmin
    .from("users")
    .select("id_user, is_active, id_role")
    .eq("auth_user_id", authUser.id)
    .maybeSingle();

  if (userError) {
    throw serviceUnavailableError(
      "Gagal memuat data pengguna dari database Core.",
      "CORE_USER_LOOKUP_FAILED",
    );
  }

  if (!user) {
    throw forbiddenError("Akun pengguna tidak ditemukan.", "USER_NOT_FOUND");
  }

  const { data: role, error: roleError } = await supabaseAdmin
    .from("roles")
    .select("kode_role")
    .eq("id_role", user.id_role)
    .maybeSingle();

  if (roleError || !role) {
    throw forbiddenError("Role pengguna tidak dikenali.", "INVALID_ROLE");
  }

  const { data: assignments, error: assignmentError } = await supabaseAdmin
    .from("cycle_assignments")
    .select("id_assignment, siklus")
    .eq("id_user", user.id_user)
    .eq("is_active", true);

  if (assignmentError) {
    throw serviceUnavailableError(
      "Gagal memuat penugasan siklus pengguna.",
      "CORE_ASSIGNMENT_LOOKUP_FAILED",
    );
  }

  const cycles = (assignments ?? []).map((a) => a.siklus);
  const revenueAssignment = (assignments ?? []).find(
    (a) => a.siklus === REVENUE_CYCLE_ID,
  );

  let assignedDuties = [];
  if (revenueAssignment) {
    const { data: dutyRows, error: dutyError } = await supabaseAdmin
      .from("assignment_duties")
      .select("duties!inner(kode_duty, siklus)")
      .eq("id_assignment", revenueAssignment.id_assignment)
      .eq("duties.siklus", REVENUE_CYCLE_ID);

    if (dutyError) {
      throw serviceUnavailableError(
        "Gagal memuat daftar duty pengguna.",
        "CORE_DUTY_LOOKUP_FAILED",
      );
    }

    assignedDuties = (dutyRows ?? []).flatMap((row) => {
      const relations = Array.isArray(row.duties)
        ? row.duties
        : row.duties
          ? [row.duties]
          : [];
      return relations.map((d) => d.kode_duty);
    });
  }

  const eligibleDuties = ROLE_ELIGIBLE_DUTIES[role.kode_role] ?? [];
  const effectiveDuties = [...new Set(assignedDuties)].filter((duty) =>
    eligibleDuties.includes(duty),
  );

  return Object.freeze({
    userId: authUser.id.toLowerCase(),
    appUserId: user.id_user,
    role: role.kode_role,
    active: user.is_active === true,
    cycles: Object.freeze(cycles),
    duties: Object.freeze(effectiveDuties),
    isStub: false,
  });
}

/**
 * Mengambil konteks `actor` terverifikasi dari request server.
 * @param {Request} request
 */
export async function resolveActor(request) {
  if (isStubMode() && request.headers.get("x-dev-user-id")) {
    return resolveStubActorFromHeaders(request);
  }

  return resolveSupabaseActorFromRequest(request);
}

/**
 * Mengecek apakah actor memiliki duty spesifik pada siklus `pendapatan`.
 * @param {{ active: boolean, role: string, cycles: readonly string[], duties: readonly string[] } | null | undefined} actor
 * @param {string} duty
 * @returns {boolean}
 */
export function hasDuty(actor, duty) {
  if (!actor || actor.active !== true) return false;
  if (
    !ROLES[actor.role] ||
    actor.role === ROLES.SYSTEM_ADMIN ||
    actor.role === ROLES.HR_PAYROLL_STAFF
  ) {
    return false;
  }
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
 * `SYSTEM_ADMIN` dan `HR_PAYROLL_STAFF` selalu ditolak dengan `403 SYSTEM_ADMIN_FORBIDDEN`.
 * @param {any} actor
 * @param {{ duty?: string, anyOfDuties?: string[], financeReadOnly?: boolean }} [requirements]
 */
export function assertAuthorized(
  actor,
  { duty, anyOfDuties, financeReadOnly = false } = {},
) {
  if (!actor) {
    throw unauthenticatedError();
  }

  if (actor.active !== true) {
    throw forbiddenError("Akun pengguna sedang tidak aktif.", "ACCOUNT_INACTIVE");
  }

  if (!ROLES[actor.role]) {
    throw forbiddenError("Role pengguna tidak dikenali.", "INVALID_ROLE");
  }

  if (
    actor.role === ROLES.SYSTEM_ADMIN ||
    actor.role === ROLES.HR_PAYROLL_STAFF
  ) {
    throw forbiddenError(
      `Role ${actor.role} tidak memiliki wewenang operasional maupun approval bisnis pada siklus "${REVENUE_CYCLE_ID}".`,
      "SYSTEM_ADMIN_FORBIDDEN",
    );
  }

  if (
    financeReadOnly &&
    actor.role === ROLES.FINANCE_STAFF &&
    duty === REVENUE_DUTIES.CYCLE_READ
  ) {
    return;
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
 */
export function withRevenueAuth(options, handler) {
  return async function revenueRouteHandler(request, routeContext) {
    try {
      const actor = await resolveActor(request);
      assertAuthorized(actor, {
        duty: options?.duty,
        anyOfDuties: options?.anyOfDuties,
        financeReadOnly: options?.financeReadOnly,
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
