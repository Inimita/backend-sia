
import { supabaseAdmin } from "@/lib/supabase/admin";

// Mencari akun berdasarkan username atau email
export async function findUserByIdentifier(identifier: string) {
  const columns = `
    id_user,
    username,
    email,
    nama_lengkap,
    is_active,
    auth_user_id,
    id_role,
    id_karyawan
  `;

  const { data: userByUsername, error: usernameError } =
    await supabaseAdmin
      .from("users")
      .select(columns)
      .eq("username", identifier)
      .maybeSingle();

  if (usernameError) throw usernameError;

  if (userByUsername) return userByUsername;

  const { data: userByEmail, error: emailError } =
    await supabaseAdmin
      .from("users")
      .select(columns)
      .eq("email", identifier)
      .maybeSingle();

  if (emailError) throw emailError;

  return userByEmail;
}

// Mengambil user berdasarkan ID internal
// export async function findUserById(id_user: number) {
//   const { data, error } = await supabaseAdmin
//     .from("users")
//     .select(`
//       id_user,
//       username,
//       email,
//       nama_lengkap,
//       is_active,
//       auth_user_id,
//       id_role,
//       id_karyawan
//     `)
//     .eq("id_user", id_user)
//     .maybeSingle();

//   if (error) throw error;

//   return data;
// }