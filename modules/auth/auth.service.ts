
import { loginSchema } from "./auth.schema";
import * as repository from "./auth.repository";
import { createClient } from "@/lib/supabase/server";

export async function loginService(body: unknown) {
  // 1. Validasi input
  const validatedData = loginSchema.parse(body);

  const { identifier, password } = validatedData;

  // 2. Cari akun di public.users
  const user = await repository.findUserByIdentifier(identifier);
console.log("LOGIN DEBUG:", {
  found: !!user,
  username: user?.username,
  email: user?.email,
  is_active: user?.is_active,
  auth_user_id: user?.auth_user_id,
});
  if (!user || !user.is_active) {
    throw new Error(user ? "ACCOUNT_INACTIVE" : "INVALID_CREDENTIALS");
  }

  // 3. Pastikan akun sudah terhubung dengan Supabase Auth
  if (!user.auth_user_id) {
    throw new Error("AUTH_ACCOUNT_NOT_LINKED");
  }

  // 4. Buat Supabase client berdasarkan cookies
  const supabase = await createClient();

  // 5. Login melalui Supabase Auth
  const { data, error } = await supabase.auth.signInWithPassword({
    email: user.email,
    password,
  });
console.log("SUPABASE AUTH DEBUG:", {
  hasUser: !!data.user,
  authUserId: data.user?.id,
  error: error?.message,
});
  if (error || !data.user) {
    throw new Error("INVALID_CREDENTIALS");
  }

  // 6. Pastikan identitas Auth sesuai dengan akun aplikasi
  if (data.user.id !== user.auth_user_id) {
    await supabase.auth.signOut();
    throw new Error("AUTH_ACCOUNT_MISMATCH");
  }

  // 7. Kembalikan data publik
  return {
    user: {
      id_user: user.id_user,
      username: user.username,
      email: user.email,
      nama_lengkap: user.nama_lengkap,
      is_active: user.is_active,
      id_role: user.id_role,
      id_karyawan: user.id_karyawan,
    },
  };
}