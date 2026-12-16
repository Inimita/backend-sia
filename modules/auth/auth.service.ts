
import { loginSchema } from "./auth.schema";
import * as repository from "./auth.repository";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function loginService(body: unknown) {
  const validatedData = loginSchema.parse(body);
  const { identifier, password } = validatedData;
  let user = await repository.findUserByIdentifier(identifier);

  if (user && !user.is_active) {
    throw new Error("ACCOUNT_INACTIVE");
  }
  if (user && !user.auth_user_id) {
    throw new Error("AUTH_ACCOUNT_NOT_LINKED");
  }

  const supabase = await createClient();
  let authEmail = identifier.trim();

  if (user) {
    const { data: authAccount, error: authLookupError } =
      await supabaseAdmin.auth.admin.getUserById(user.auth_user_id);

    if (authLookupError) {
      console.error("Supabase Auth account lookup failed:", authLookupError);
      throw new Error("AUTH_ACCOUNT_LOOKUP_FAILED");
    }

    if (!authAccount.user?.email) {
      throw new Error("AUTH_ACCOUNT_NOT_LINKED");
    }

    authEmail = authAccount.user.email;
  } else if (!identifier.includes("@")) {
    throw new Error("INVALID_CREDENTIALS");
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email: authEmail,
    password,
  });

  if (error || !data.user) {
    throw new Error("INVALID_CREDENTIALS");
  }

  if (!user) {
    try {
      user = await repository.findUserByAuthId(data.user.id);
    } catch (lookupError) {
      await supabase.auth.signOut();
      throw lookupError;
    }

    if (!user || !user.is_active) {
      await supabase.auth.signOut();
      throw new Error(user ? "ACCOUNT_INACTIVE" : "INVALID_CREDENTIALS");
    }
  }

  if (data.user.id !== user.auth_user_id) {
    await supabase.auth.signOut();
    throw new Error("AUTH_ACCOUNT_MISMATCH");
  }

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