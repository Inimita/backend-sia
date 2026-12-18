
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isReportReader } from "@/lib/auth/authorize";

type DutyRelation = {
  kode_duty: string;
  siklus: string;
};

type AssignmentDutyRow = {
  duties: DutyRelation | DutyRelation[] | null;
};

export async function GET() {
  try {
    // 1. Periksa session Supabase Auth
    const supabase = await createClient();

    const {
      data: { user: authUser },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !authUser) {
      return NextResponse.json(
        {
          success: false,
          message: "Unauthorized. Silakan login terlebih dahulu.",
        },
        { status: 401 }
      );
    }

    // 2. Ambil data user aplikasi
    const { data: user, error: userError } = await supabaseAdmin
      .from("users")
      .select(`
        id_user,
        username,
        email,
        nama_lengkap,
        is_active,
        id_role,
        id_karyawan
      `)
      .eq("auth_user_id", authUser.id)
      .maybeSingle();

    if (userError) throw userError;

    if (!user || !user.is_active) {
      await supabase.auth.signOut();

      return NextResponse.json(
        {
          success: false,
          message: "Akun tidak ditemukan atau tidak aktif",
        },
        { status: 403 }
      );
    }

    // 3. Ambil kode role
    const { data: role, error: roleError } = await supabaseAdmin
      .from("roles")
      .select("kode_role")
      .eq("id_role", user.id_role)
      .maybeSingle();

    if (roleError) throw roleError;

    if (!role) {
      return NextResponse.json(
        {
          success: false,
          message: "Role pengguna tidak ditemukan",
        },
        { status: 403 }
      );
    }

    // 4. Ambil seluruh assignment aktif user
    const { data: assignments, error: assignmentError } =
      await supabaseAdmin
        .from("cycle_assignments")
        .select("id_assignment, siklus")
        .eq("id_user", user.id_user)
        .eq("is_active", true)
        // Assignment terbaru lebih dulu: frontend memakai urutan ini untuk
        // menentukan halaman awal setelah login.
        .order("assigned_at", { ascending: false, nullsFirst: false })
        .order("id_assignment", { ascending: false });

    if (assignmentError) throw assignmentError;

    // 5. Ambil duty untuk setiap assignment
    const mappedAssignments = await Promise.all(
      (assignments ?? []).map(async (assignment) => {
        const { data: dutyRows, error: dutyError } =
          await supabaseAdmin
            .from("assignment_duties")
            .select("duties!inner(kode_duty, siklus)")
            .eq("id_assignment", assignment.id_assignment)
            .eq("duties.siklus", assignment.siklus);

        if (dutyError) throw dutyError;

        const rows = (dutyRows ?? []) as unknown as AssignmentDutyRow[];

        const duties = rows.flatMap((row) => {
          const relations = Array.isArray(row.duties)
            ? row.duties
            : row.duties
              ? [row.duties]
              : [];

          return relations.map((duty) => duty.kode_duty);
        });

        return {
          cycle: assignment.siklus,
          duties: [...new Set(duties)],
        };
      })
    );

    // 6. Kembalikan data user beserta role dan assignment
    return NextResponse.json({
      success: true,
      message: "Data pengguna berhasil diambil",
      data: {
        // Field asli database
        id_user: user.id_user,
        username: user.username,
        email: user.email,
        nama_lengkap: user.nama_lengkap,
        is_active: user.is_active,
        id_role: user.id_role,
        id_karyawan: user.id_karyawan,

        // Field yang dibutuhkan FE
        id: String(user.id_user),
        name: user.nama_lengkap ?? user.username,
        role: role.kode_role,
        active: user.is_active,
        assignments: mappedAssignments,
        // Pegawai Keuangan dan seluruh Manager boleh melihat laporan & jurnal semua siklus.
        finance_reader: await isReportReader(user.id_user, role.kode_role),
      },
    });
  } catch (error) {
    console.error("Get Current User Error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Terjadi kesalahan pada server",
      },
      { status: 500 }
    );
  }
}