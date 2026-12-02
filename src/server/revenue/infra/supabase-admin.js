/**
 * Klien Supabase Server-Only khusus domain Siklus Pendapatan (`pendapatan`).
 * DILARANG mengimpor file ini di komponen browser/client.
 */

import { createClient } from "@supabase/supabase-js";
import { RevenueError } from "../lib/errors.js";

if (typeof window !== "undefined") {
  throw new Error(
    "Pelanggaran keamanan: supabase-admin.js hanya boleh dijalankan di sisi server.",
  );
}

/** @type {import("@supabase/supabase-js").SupabaseClient | null} */
let cachedSupabaseAdmin = null;

/**
 * Mengembalikan singleton Supabase client dengan service role key.
 * Inisialisasi bersifat lazy agar proses build statis Next.js tetap aman.
 */
export function getSupabaseAdmin() {
  if (cachedSupabaseAdmin) {
    return cachedSupabaseAdmin;
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new RevenueError({
      status: 500,
      code: "SUPABASE_ENV_MISSING",
      message:
        "Konfigurasi NEXT_PUBLIC_SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum tersedia di server.",
    });
  }

  cachedSupabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  return cachedSupabaseAdmin;
}
