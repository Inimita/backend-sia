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