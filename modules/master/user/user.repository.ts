import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  CreateUserInput,
  UpdateUserInput,
} from "./user.types";

const TABLE = "users";

// GET semua user
export async function getAllUser() {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select("id_user, username, email, nama_lengkap, is_active, created_at")
    .order("id_user", { ascending: true });

  if (error) throw error;
  return data;
}

// GET user berdasarkan ID
export async function getUserById(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select("id_user, username, email, nama_lengkap, is_active, created_at")
    .eq("id_user", id)
    .maybeSingle();

  if (error) throw error;
  return data;
}

// CREATE user
export async function createUser(input: CreateUserInput) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .insert(input)
    .select("id_user, username, email, nama_lengkap, is_active, created_at")
    .single();

  if (error) throw error;
  return data;
}

// UPDATE user
export async function updateUser(id: number, input: UpdateUserInput) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .update(input)
    .eq("id_user", id)
    .select("id_user, username, email, nama_lengkap, is_active, created_at")
    .maybeSingle();

  if (error) throw error;
  return data;
}

// DELETE user
export async function deleteUser(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .delete()
    .eq("id_user", id)
    .select("id_user, username, email, nama_lengkap, is_active, created_at")
    .maybeSingle();

  if (error) throw error;
  return data;
}