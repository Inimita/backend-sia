
import * as repository from "./authorization.repository";
import type {
  Cycle,
  AuthorizationResult,
} from "./authorization.types";

// Memeriksa apakah user boleh melakukan suatu aktivitas
export async function authorizeDuty(
  authUserId: string,
  siklus: Cycle,
  kode_duty: string
): Promise<AuthorizationResult> {
  // 1. Cari user berdasarkan sesi Supabase Auth
  const user = await repository.findUserByAuthId(authUserId);

  if (!user) {
    return {
      allowed: false,
      message: "USER_NOT_FOUND",
    };
  }

  // 2. Pastikan akun aktif
  if (!user.is_active) {
    return {
      allowed: false,
      message: "ACCOUNT_INACTIVE",
    };
  }

  // 3. Periksa apakah role memiliki duty tersebut
  const roleAllowed = await repository.hasRoleDuty(
    user.id_role,
    kode_duty,
    siklus
  );

  if (!roleAllowed) {
    return {
      allowed: false,
      message: "ROLE_DUTY_NOT_ALLOWED",
    };
  }

  if (siklus === "produksi" && kode_duty === "journals:write") {
    const roleCode = await repository.findRoleCode(user.id_role);
    if (roleCode === "FINANCE_STAFF") {
      return {
        allowed: false,
        message: "PRODUCTION_JOURNAL_WRITE_AUTOMATED",
      };
    }
  }

  // 4. Cari assignment aktif user pada siklus
  const assignment = await repository.findActiveAssignment(
    user.id_user,
    siklus
  );

  if (!assignment) {
    return {
      allowed: false,
      message: "CYCLE_ASSIGNMENT_NOT_FOUND",
    };
  }

  // Jurnal Produksi dapat dibaca oleh seluruh anggota aktif siklus produksi,
  // sedangkan jurnal hanya dapat ditulis oleh role yang diizinkan dan memiliki
  // assignment produksi aktif.
  if (
    siklus === "produksi" &&
    (kode_duty === "journals:read" || kode_duty === "journals:write")
  ) {
    return {
      allowed: true,
      message: "AUTHORIZED",
      context: {
        id_user: user.id_user,
        id_role: user.id_role,
        siklus,
        id_assignment: assignment.id_assignment,
      },
    };
  }

  // 5. Periksa apakah duty benar-benar diberikan kepada user
  const assignedDuty = await repository.hasAssignmentDuty(
    assignment.id_assignment,
    kode_duty,
    siklus
  );

  if (!assignedDuty) {
    return {
      allowed: false,
      message: "DUTY_NOT_ASSIGNED",
    };
  }

  // 6. Semua pemeriksaan berhasil
  return {
    allowed: true,
    message: "AUTHORIZED",
    context: {
      id_user: user.id_user,
      id_role: user.id_role,
      siklus,
      id_assignment: assignment.id_assignment,
    },
  };
}