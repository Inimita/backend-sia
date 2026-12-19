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

// "Finance" = seluruh Finance Staff + Manager Finance. Manager Finance
// dikenali dari penugasan perpajakan `tax:read` (pajak hanya milik Keuangan).
async function isFinanceUser(result: {
  authUserId: string;
  kode_role: string;
}): Promise<boolean> {
  if (result.kode_role === FINANCE_STAFF_ROLE) return true;
  const duty = await authorizeDuty(result.authUserId, "perpajakan", "tax:read");
  return duty.allowed;
}

const KEUANGAN_DEPARTEMEN = "Keuangan";

// Pegawai departemen Keuangan (mis. manager tiap siklus keuangan) termasuk Finance
// untuk keperluan MELIHAT laporan & jurnal. Posting tetap dibatasi per siklus.
export async function isKeuanganEmployee(idUser: number): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("karyawan")
    .select("departemen(nama_departemen)")
    .eq("id_user", idUser)
    .is("tanggal_keluar", null)
    .maybeSingle();
  if (error) throw error;
  const dept = (data as { departemen?: { nama_departemen?: string } | { nama_departemen?: string }[] | null } | null)
    ?.departemen;
  const nama = Array.isArray(dept) ? dept[0]?.nama_departemen : dept?.nama_departemen;
  return nama === KEUANGAN_DEPARTEMEN;
}

const MANAGER_APPROVER_ROLE = "MANAGER_APPROVER";

// Pembaca laporan lintas siklus (hanya MELIHAT): pegawai departemen Keuangan dan
// seluruh Manager, untuk monitoring & rekonsiliasi. Posting tetap per siklus.
export async function isReportReader(
  idUser: number,
  kodeRole: string,
): Promise<boolean> {
  if (kodeRole === MANAGER_APPROVER_ROLE) return true;
  return isKeuanganEmployee(idUser);
}

// Laporan & jurnal seluruh siklus dapat dibaca semua Finance: Finance Staff,
// Manager Finance (pajak), pegawai departemen Keuangan, dan seluruh Manager.
export async function requireFinanceAccess(): Promise<FinanceGuardResult> {
  const result = await resolveActiveUserWithRole();
  if (!result.authorized) return result;
  if (await isFinanceUser(result)) return result;
  if (await isReportReader(result.id_user, result.kode_role)) return result;
  return forbidden("Laporan dan jurnal hanya dapat dilihat oleh Finance.");
}

// Manager Finance: role MANAGER_APPROVER yang juga Finance (duty perpajakan
// tax:read). Dipakai untuk tutup buku dan finalisasi rekonsiliasi bank.
export async function requireFinanceManager(): Promise<FinanceGuardResult> {
  const result = await resolveActiveUserWithRole();
  if (!result.authorized) return result;
  if (result.kode_role === MANAGER_APPROVER_ROLE && (await isFinanceUser(result))) {
    return result;
  }
  return forbidden("Aktivitas ini hanya untuk Manager Finance.");
}

// Laporan pajak hanya untuk Finance (Finance Staff dan Manager Finance).
export async function requireTaxReportAccess(): Promise<FinanceGuardResult> {
  const result = await resolveActiveUserWithRole();
  if (!result.authorized) return result;
  if (await isFinanceUser(result)) return result;
  return forbidden("Laporan pajak hanya dapat dilihat oleh Finance.");
}

// ACC + bayar pajak: wajib memiliki duty perpajakan `tax:approve` dan `tax:pay`.
export async function requireTaxApproveAndPay(): Promise<AuthorizationGuardResult> {
  const approve = await requireAuthorization("perpajakan", "tax:approve");
  if (!approve.authorized) return approve;

  const pay = await requireAuthorization("perpajakan", "tax:pay");
  if (!pay.authorized) return pay;

  return pay;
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
// Baca jurnal siklus: anggota siklus dengan duty journals:read, atau seluruh
// Finance (staf & manager) yang boleh melihat semua laporan dan jurnal.
export async function requireCycleJournalRead(
  siklus: Cycle
): Promise<AuthorizationGuardResult | FinanceGuardResult> {
  const cycle = await requireAuthorization(siklus, "journals:read");
  if (cycle.authorized) return cycle;
  const finance = await requireFinanceAccess();
  if (finance.authorized) return finance;
  return cycle;
}

// Lolos bila pengguna memegang salah satu duty siklus yang disebut.
// allowFinance: seluruh Finance (staf & manager) juga boleh (baca laporan).
export async function requireAnyAuthorization(
  siklus: Cycle,
  kodeDuties: readonly string[],
  options: { allowFinance?: boolean } = {}
): Promise<AuthorizationGuardResult | FinanceGuardResult> {
  let first: AuthorizationGuardResult | null = null;
  for (const kodeDuty of kodeDuties) {
    const result = await requireAuthorization(siklus, kodeDuty);
    if (result.authorized) return result;
    first ??= result;
    // Belum login: tidak perlu memeriksa duty lain.
    if (result.response.status === 401) return result;
  }
  if (options.allowFinance) {
    const finance = await requireFinanceAccess();
    if (finance.authorized) return finance;
  }
  return first!;
}
