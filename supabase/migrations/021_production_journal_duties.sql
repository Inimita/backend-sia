-- Align production journal permissions with the frontend duty catalog.
-- This migration only seeds duties and grants; it does not change the schema.
BEGIN;

DO $$
DECLARE
  v_duty RECORD;
  v_id_duty INT;
  v_role RECORD;
  v_id_assignment INT;
BEGIN
  FOR v_duty IN
    SELECT *
    FROM (
      VALUES
        (
          'journals:read',
          'Lihat jurnal produksi',
          'Melihat jurnal Siklus Produksi',
          ARRAY['SYSTEM_ADMIN', 'OPERATIONS_STAFF', 'FINANCE_STAFF', 'HR_PAYROLL_STAFF', 'MANAGER_APPROVER']::TEXT[]
        ),
        (
          'journals:write',
          'Buat dan ubah draft jurnal produksi',
          'Membuat dan mengubah jurnal produksi berstatus Draft',
          ARRAY['FINANCE_STAFF']::TEXT[]
        ),
        (
          'journals:post',
          'Posting jurnal produksi',
          'Memposting jurnal produksi berstatus Draft',
          ARRAY['FINANCE_STAFF']::TEXT[]
        )
    ) AS permissions(kode_duty, nama_duty, deskripsi_duty, eligible_roles)
  LOOP
    SELECT d.id_duty
    INTO v_id_duty
    FROM public.duties d
    WHERE d.kode_duty = v_duty.kode_duty
      AND d.siklus = 'produksi';

    IF v_id_duty IS NULL THEN
      INSERT INTO public.duties (
        kode_duty,
        nama_duty,
        deskripsi_duty,
        siklus
      )
      VALUES (
        v_duty.kode_duty,
        v_duty.nama_duty,
        v_duty.deskripsi_duty,
        'produksi'
      )
      RETURNING id_duty INTO v_id_duty;
    END IF;

    FOR v_role IN
      SELECT r.id_role
      FROM public.roles r
      WHERE r.kode_role = ANY(v_duty.eligible_roles)
    LOOP
      INSERT INTO public.role_duties (id_role, id_duty)
      SELECT v_role.id_role, v_id_duty
      WHERE NOT EXISTS (
        SELECT 1
        FROM public.role_duties rd
        WHERE rd.id_role = v_role.id_role
          AND rd.id_duty = v_id_duty
      );

      FOR v_id_assignment IN
        SELECT ca.id_assignment
        FROM public.cycle_assignments ca
        JOIN public.users u ON u.id_user = ca.id_user
        WHERE u.id_role = v_role.id_role
          AND u.is_active = TRUE
          AND ca.siklus = 'produksi'
          AND ca.is_active = TRUE
      LOOP
        INSERT INTO public.assignment_duties (
          id_assignment,
          id_duty,
          siklus
        )
        SELECT v_id_assignment, v_id_duty, 'produksi'
        WHERE NOT EXISTS (
          SELECT 1
          FROM public.assignment_duties ad
          WHERE ad.id_assignment = v_id_assignment
            AND ad.id_duty = v_id_duty
            AND ad.siklus = 'produksi'
        );
      END LOOP;
    END LOOP;

    v_id_duty := NULL;
  END LOOP;
END $$;

COMMIT;
