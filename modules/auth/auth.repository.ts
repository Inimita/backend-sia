
import { supabaseAdmin } from "@/lib/supabase/admin";

const USER_COLUMNS = `
  id_user,
  username,
  email,
  nama_lengkap,
  is_active,
  auth_user_id,
  id_role,
  id_karyawan
`;

// Mencari akun berdasarkan username atau email
export async function findUserByIdentifier(identifier: string) {
  const normalizedIdentifier = identifier.trim();

  const { data: userByUsername, error: usernameError } =
    await supabaseAdmin
      .from("users")
      .select(USER_COLUMNS)
      .eq("username", normalizedIdentifier)
      .maybeSingle();

  if (usernameError) throw usernameError;

  if (userByUsername) return userByUsername;

  const { data: userByEmail, error: emailError } =
    await supabaseAdmin
      .from("users")
      .select(USER_COLUMNS)
      .eq("email", normalizedIdentifier.toLowerCase())
      .maybeSingle();

  if (emailError) throw emailError;

  return userByEmail;
}

export async function findUserByAuthId(authUserId: string) {
  const { data, error } = await supabaseAdmin
    .from("users")
    .select(USER_COLUMNS)
    .eq("auth_user_id", authUserId)
    .maybeSingle();

  if (error) throw error;
  return data;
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