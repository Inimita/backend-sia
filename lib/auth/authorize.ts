import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { authorizeDuty } from "@/modules/authorization/authorization.service";
import type {
  Cycle,
  AuthorizationContext,
} from "@/modules/authorization/authorization.types";

type AuthorizationGuardResult =
  | {
      authorized: true;
      authUserId: string;
      context: AuthorizationContext;
    }
  | {
      authorized: false;
      response: NextResponse;
    };

export async function requireAuthorization(
  siklus: Cycle,
  kodeDuty: string
): Promise<AuthorizationGuardResult> {
  // 1. Periksa sesi Supabase Auth
  const supabase = await createClient();

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return {
      authorized: false,
      response: NextResponse.json(
        {
          success: false,
          message: "Unauthorized. Silakan login terlebih dahulu.",
        },
        { status: 401 }
      ),
    };
  }

  // 2. Periksa hak akses berdasarkan role dan assignment
  const authorization = await authorizeDuty(
    user.id,
    siklus,
    kodeDuty
  );

  if (!authorization.allowed || !authorization.context) {
    return {
      authorized: false,
      response: NextResponse.json(
        {
          success: false,
          message: "Anda tidak memiliki izin untuk aktivitas ini.",
          authorization: authorization.message,
        },
        { status: 403 }
      ),
    };
  }

  // 3. Kembalikan konteks pengguna yang sudah terotorisasi
  return {
    authorized: true,
    authUserId: user.id,
    context: authorization.context,
  };
}

export async function requireNonFinanceMutationAuthorization(
  siklus: Cycle,
  kodeDuty: string
): Promise<AuthorizationGuardResult> {
  const authorization = await requireAuthorization(siklus, kodeDuty);
  if (!authorization.authorized) return authorization;

  const { data: role, error: roleError } = await supabaseAdmin
    .from("roles")
    .select("kode_role")
    .eq("id_role", authorization.context.id_role)
    .maybeSingle();

  if (roleError) throw roleError;
  if (!role) {
    return forbidden("Role pengguna tidak dapat diverifikasi.");
  }
  if (role.kode_role === FINANCE_STAFF_ROLE) {
    return forbidden("Finance Staff hanya memiliki akses baca laporan dan jurnal.");
  }

  return authorization;
}

// Memeriksa apakah pengguna merupakan System Admin
export async function requireSystemAdmin() {
  // 1. Periksa sesi Supabase Auth
  const supabase = await createClient();

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return {
      authorized: false as const,
      response: NextResponse.json(
        {
          success: false,
          message: "Unauthorized. Silakan login terlebih dahulu.",
        },
        { status: 401 }
      ),
    };
  }

  // 2. Cari data user aplikasi
  const { data: appUser, error: userError } = await supabaseAdmin
    .from("users")
    .select("id_user, id_role, is_active")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (userError) throw userError;

  if (!appUser || !appUser.is_active) {
    return {
      authorized: false as const,
      response: NextResponse.json(
        {
          success: false,
          message: "Akun tidak ditemukan atau tidak aktif.",
        },
        { status: 403 }
      ),
    };
  }

  // 3. Periksa kode role
  const { data: role, error: roleError } = await supabaseAdmin
    .from("roles")
    .select("kode_role")
    .eq("id_role", appUser.id_role)
    .maybeSingle();

  if (roleError) throw roleError;

  if (!role || role.kode_role !== "SYSTEM_ADMIN") {
    return {
      authorized: false as const,
      response: NextResponse.json(
        {
          success: false,
          message: "Anda tidak memiliki izin sebagai System Admin.",
        },
        { status: 403 }
      ),
    };
  }

  // 4. Berhasil
  return {
    authorized: true as const,
    id_user: appUser.id_user,
    id_role: appUser.id_role,
  };
}

export type AuthenticatedKaryawanResult =
  | {
      authenticated: true;
      authUserId: string;
      id_user: number;
      id_role: number;
      id_karyawan: number;
    }
  | {
      authenticated: false;
      response: NextResponse;
    };

// Mengambil identitas karyawan yang sedang login tanpa mengandalkan role tertentu.
export async function requireAuthenticatedKaryawan(): Promise<AuthenticatedKaryawanResult> {
  const supabase = await createClient();

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return {
      authenticated: false,
      response: NextResponse.json(
        {
          success: false,
          message: "Unauthorized. Silakan login terlebih dahulu.",
        },
        { status: 401 }
      ),
    };
  }

  const { data: appUser, error: userError } = await supabaseAdmin
    .from("users")
    .select("id_user, id_role, is_active")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (userError) throw userError;

  if (!appUser || !appUser.is_active) {
    return {
      authenticated: false,
      response: NextResponse.json(
        {
          success: false,
          message: "Akun tidak ditemukan atau tidak aktif.",
        },
        { status: 403 }
      ),
    };
  }

  const { data: karyawan, error: karyawanError } = await supabaseAdmin
    .from("karyawan")
    .select("id_karyawan")
    .eq("id_user", appUser.id_user)
    .maybeSingle();

  if (karyawanError) throw karyawanError;

  if (!karyawan) {
    return {
      authenticated: false,
      response: NextResponse.json(
        {
          success: false,
          message: "Akun pengguna belum terhubung dengan data karyawan.",
        },
        { status: 403 }
      ),
    };
  }

  return {
    authenticated: true,
    authUserId: user.id,
    id_user: appUser.id_user,
    id_role: appUser.id_role,
    id_karyawan: karyawan.id_karyawan,
  };
}

// Memastikan pengguna login dan aktif untuk akses baca lintas siklus (Buku Besar & Pajak)
export async function requireAuthenticatedUser() {
  const supabase = await createClient();

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return {
      authorized: false as const,
      response: NextResponse.json(
        {
          success: false,
          message: "Unauthorized. Silakan login terlebih dahulu.",
        },
        { status: 401 }
      ),
    };
  }

  const { data: appUser, error: userError } = await supabaseAdmin
    .from("users")
    .select("id_user, id_role, is_active")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (userError) throw userError;

  if (!appUser || !appUser.is_active) {
    return {
      authorized: false as const,
      response: NextResponse.json(
        {
          success: false,
          message: "Akun tidak ditemukan atau tidak aktif.",
        },
        { status: 403 }
      ),
    };
  }

  return {
    authorized: true as const,
    authUserId: user.id,
    id_user: appUser.id_user,
    id_role: appUser.id_role,
  };
}

// ── AKSES FINANCE STAFF (Laporan Pajak, Jurnal, Buku Besar) ──────────────

const FINANCE_STAFF_ROLE = "FINANCE_STAFF";

type FinanceGuardResult =
  | {
      authorized: true;
      authUserId: string;
      id_user: number;
      id_role: number;
      kode_role: string;
    }
  | {
      authorized: false;
      response: NextResponse;
    };

type FinanceCycleReadResult =
  | {
      authorized: true;
      authUserId: string;
      id_user: number;
      id_role: number;
      context?: AuthorizationContext;
    }
  | {
      authorized: false;
      response: NextResponse;
    };

const FINANCE_CROSS_CYCLE_READ_DUTIES = new Set([
  "cycle:read",
  "journals:read",
  "payroll:totals",
]);

/**
 * Allows FINANCE_STAFF to read reporting data across cycles without granting
 * operational write duties or individual payroll access.
 */
export async function requireFinanceCycleRead(
  siklus: Cycle,
  kodeDuty: string
): Promise<FinanceCycleReadResult> {
  const authorization = await requireAuthorization(siklus, kodeDuty);
  if (authorization.authorized) {
    return {
      authorized: true,
      authUserId: authorization.authUserId,
      id_user: authorization.context.id_user,
      id_role: authorization.context.id_role,
      context: authorization.context,
    };
  }

  if (
    authorization.response.status === 401 ||
    !FINANCE_CROSS_CYCLE_READ_DUTIES.has(kodeDuty)
  ) {
    return authorization;
  }

  const finance = await resolveActiveUserWithRole();
  if (!finance.authorized || finance.kode_role !== FINANCE_STAFF_ROLE) {
    return authorization;
  }

  return {
    authorized: true,
    authUserId: finance.authUserId,
    id_user: finance.id_user,
    id_role: finance.id_role,
  };
}

function forbidden(message: string) {
  return {
    authorized: false as const,
    response: NextResponse.json({ success: false, message }, { status: 403 }),
  };
}

async function resolveActiveUserWithRole(): Promise<FinanceGuardResult> {
  const session = await requireAuthenticatedUser();
  if (!session.authorized) return session;

  const { data: role, error: roleError } = await supabaseAdmin
    .from("roles")
    .select("kode_role")
    .eq("id_role", session.id_role)
    .maybeSingle();

  if (roleError) throw roleError;

  return {
    authorized: true,
    authUserId: session.authUserId,
    id_user: session.id_user,
    id_role: session.id_role,
    kode_role: role?.kode_role ?? "",
  };
}

// Hanya user dengan role FINANCE_STAFF (contoh: mengajukan tagihan setoran pajak).
export async function requireFinanceStaff(): Promise<FinanceGuardResult> {
  const result = await resolveActiveUserWithRole();
  if (!result.authorized) return result;

  if (result.kode_role !== FINANCE_STAFF_ROLE) {
    return forbidden("Aktivitas ini hanya untuk Finance Staff.");
  }
  return result;
}

// Laporan pajak dapat dilihat seluruh Finance Staff,
// atau user lain yang diberi duty perpajakan `tax:read`.
export async function requireTaxReportAccess(): Promise<FinanceGuardResult> {
  const result = await resolveActiveUserWithRole();
  if (!result.authorized) return result;

  if (result.kode_role === FINANCE_STAFF_ROLE) return result;

  const duty = await authorizeDuty(result.authUserId, "perpajakan", "tax:read");
  if (duty.allowed) return result;

  return forbidden("Laporan pajak hanya dapat dilihat oleh Finance Staff.");
}

// ACC + bayar pajak: wajib memiliki duty perpajakan `tax:approve` dan `tax:pay`.
export async function requireTaxApproveAndPay(): Promise<AuthorizationGuardResult> {
  const approve = await requireAuthorization("perpajakan", "tax:approve");
  if (!approve.authorized) return approve;

  const pay = await requireAuthorization("perpajakan", "tax:pay");
  if (!pay.authorized) return pay;

  return pay;
}

// Finance Staff hanya boleh membaca payroll per individu bila diberi salary:read.
// Role lain mempertahankan akses cycle:read yang sudah berlaku.
export async function requirePayrollSensitiveRead(): Promise<AuthorizationGuardResult> {
  const user = await resolveActiveUserWithRole();
  if (!user.authorized) {
    return {
      authorized: false,
      response: user.response,
    };
  }

  return requireAuthorization(
    "penggajian",
    user.kode_role === FINANCE_STAFF_ROLE ? "salary:read" : "cycle:read",
  );
}

// Membuat / memposting jurnal siklus: Finance Staff yang di-assign ke siklus tersebut.
export async function requireCycleFinanceStaff(
  siklus: Cycle
): Promise<AuthorizationGuardResult> {
  const cycle = await requireAuthorization(siklus, "cycle:read");
  if (!cycle.authorized) return cycle;

  const staff = await requireFinanceStaff();
  if (!staff.authorized) return staff;

  return cycle;
}