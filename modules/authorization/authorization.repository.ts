
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Cycle } from "./authorization.types";

// Mengambil user berdasarkan UUID Supabase Auth
export async function findUserByAuthId(authUserId: string) {
  const { data, error } = await supabaseAdmin
    .from("users")
    .select(`
      id_user,
      id_role,
      is_active
    `)
    .eq("auth_user_id", authUserId)
    .maybeSingle();

  if (error) throw error;

  return data;
}

export async function findRoleCode(id_role: number) {
  const { data, error } = await supabaseAdmin
    .from("roles")
    .select("kode_role")
    .eq("id_role", id_role)
    .maybeSingle();

  if (error) throw error;
  return data?.kode_role ?? null;
}

// Mengambil assignment aktif berdasarkan user dan siklus
export async function findActiveAssignment(
  id_user: number,
  siklus: Cycle
) {
  const { data, error } = await supabaseAdmin
    .from("cycle_assignments")
    .select(`
      id_assignment,
      id_user,
      siklus,
      is_active
    `)
    .eq("id_user", id_user)
    .eq("siklus", siklus)
    .eq("is_active", true)
    .maybeSingle();

  if (error) throw error;

  return data;
}

// Memeriksa apakah duty diizinkan untuk role
export async function hasRoleDuty(
  id_role: number,
  kode_duty: string,
  siklus: Cycle
) {
  const { data, error } = await supabaseAdmin
    .from("role_duties")
    .select(`
      id_duty,
      duties!inner (
        kode_duty,
        siklus
      )
    `)
    .eq("id_role", id_role)
    .eq("duties.kode_duty", kode_duty)
    .eq("duties.siklus", siklus)
    .maybeSingle();

  if (error) throw error;

  return Boolean(data);
}

// Memeriksa apakah duty benar-benar diberikan kepada user
export async function hasAssignmentDuty(
  id_assignment: number,
  kode_duty: string,
  siklus: Cycle
) {
  const { data, error } = await supabaseAdmin
    .from("assignment_duties")
    .select(`
      id_assignment,
      duties!inner (
        kode_duty,
        siklus
      )
    `)
    .eq("id_assignment", id_assignment)
    .eq("siklus", siklus)
    .eq("duties.kode_duty", kode_duty)
    .eq("duties.siklus", siklus)
    .maybeSingle();

  if (error) throw error;

  return Boolean(data);
}
