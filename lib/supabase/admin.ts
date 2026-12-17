import { createClient, SupabaseClient } from "@supabase/supabase-js";

let _supabaseAdmin: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient {
  if (_supabaseAdmin) return _supabaseAdmin;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Supabase environment variables belum dikonfigurasi.");
  }

  _supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  return _supabaseAdmin;
}

// Lazy proxy: the client is created on first use. Properties defined directly on
// the proxy (e.g. test mocks via node:test `mock.method`) take precedence.
export const supabaseAdmin = new Proxy({} as SupabaseClient, {
  get(target, prop) {
    const client = getSupabaseAdmin();
    const value = Object.prototype.hasOwnProperty.call(target, prop)
      ? Reflect.get(target, prop)
      : Reflect.get(client, prop);
    if (typeof value !== "function") return value;
    // Bind the client's own methods to the client; leave overrides untouched.
    return value === Reflect.get(client, prop) ? value.bind(client) : value;
  },
  getPrototypeOf() {
    return Object.getPrototypeOf(getSupabaseAdmin());
  },
});