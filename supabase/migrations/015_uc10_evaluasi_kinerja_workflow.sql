-- Migrasi 015: Workflow Evaluasi Kinerja (UC-10), Relasi Atasan Langsung, & Audit Trail
-- CATATAN: File ini disiapkan untuk ditinjau dan disetujui sebelum dijalankan di Supabase.

BEGIN;

-- 1. Tambah kolom relasi atasan langsung pada public.karyawan (INT sesuai tipe PK id_karyawan).
--    Nilai id_atasan dibiarkan NULL dan tidak diisi otomatis berdasarkan tebakan.
ALTER TABLE public.karyawan
  ADD COLUMN IF NOT EXISTS id_atasan INT NULL REFERENCES public.karyawan(id_karyawan) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_karyawan_id_atasan_not_self'
      AND conrelid = 'public.karyawan'::regclass
  ) THEN
    ALTER TABLE public.karyawan
      ADD CONSTRAINT chk_karyawan_id_atasan_not_self
      CHECK (id_atasan IS NULL OR id_atasan <> id_karyawan);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_karyawan_id_atasan
  ON public.karyawan(id_atasan);

-- 2. Tambah kolom workflow dan validasi pada public.evaluasi_kinerja.
--    id_penilai & id_validator_hr bertipe INT (identik dengan karyawan.id_karyawan).
ALTER TABLE public.evaluasi_kinerja
  ADD COLUMN IF NOT EXISTS id_penilai INT NULL REFERENCES public.karyawan(id_karyawan) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS id_validator_hr INT NULL REFERENCES public.karyawan(id_karyawan) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS status VARCHAR(30) NOT NULL DEFAULT 'Draft',
  ADD COLUMN IF NOT EXISTS catatan_validasi_hr TEXT NULL,
  ADD COLUMN IF NOT EXISTS tgl_dinilai TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS tgl_disubmit TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS tgl_divalidasi TIMESTAMPTZ NULL;

DO $$
DECLARE
  v_constraint_def TEXT;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_evaluasi_status'
      AND conrelid = 'public.evaluasi_kinerja'::regclass
  ) THEN
    ALTER TABLE public.evaluasi_kinerja
      ADD CONSTRAINT chk_evaluasi_status
      CHECK (status IN ('Draft', 'Submitted', 'Returned', 'Validated_HR'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_evaluasi_periode_format'
      AND conrelid = 'public.evaluasi_kinerja'::regclass
  ) THEN
    ALTER TABLE public.evaluasi_kinerja
      ADD CONSTRAINT chk_evaluasi_periode_format
      CHECK (periode_evaluasi ~ '^\d{4}-(0[1-9]|1[0-2])$');
  END IF;

  SELECT pg_get_constraintdef(oid)
  INTO v_constraint_def
  FROM pg_constraint
  WHERE conname = 'uq_evaluasi_karyawan_periode'
    AND conrelid = 'public.evaluasi_kinerja'::regclass;

  IF v_constraint_def IS NULL THEN
    ALTER TABLE public.evaluasi_kinerja
      ADD CONSTRAINT uq_evaluasi_karyawan_periode
      UNIQUE (id_karyawan, periode_evaluasi);
  ELSIF v_constraint_def <> 'UNIQUE (id_karyawan, periode_evaluasi)' THEN
    RAISE EXCEPTION
      'Constraint uq_evaluasi_karyawan_periode sudah ada pada public.evaluasi_kinerja tetapi definisinya berbeda: %',
      v_constraint_def;
  END IF;
END $$;

-- 3. Tabel audit trail perubahan status & validasi evaluasi kinerja.
--    Tidak menggunakan ON DELETE CASCADE dan tidak memakai ON DELETE SET NULL pada identitas aktor
--    agar id_evaluasi_snapshot, id_aktor_karyawan, dan id_aktor_user tersimpan permanen sebagai snapshot audit.
--    Catatan pengembangan mendatang: jika aksi REASSIGN ditambahkan, perbarui constraint chk_evaluasi_log_aksi
--    melalui migration terpisah.
CREATE TABLE IF NOT EXISTS public.evaluasi_kinerja_log (
  id_log BIGSERIAL PRIMARY KEY,
  id_evaluasi BIGINT NULL REFERENCES public.evaluasi_kinerja(id_evaluasi) ON DELETE SET NULL,
  id_evaluasi_snapshot BIGINT NOT NULL,
  id_karyawan_target INT NOT NULL,
  periode_evaluasi VARCHAR(30) NOT NULL CHECK (periode_evaluasi ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  id_aktor_karyawan INT NOT NULL,
  id_aktor_user INT NOT NULL,
  aksi VARCHAR(30) NOT NULL,
  status_sebelum VARCHAR(30) NULL,
  status_sesudah VARCHAR(30) NULL,
  catatan TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_evaluasi_log_aksi
    CHECK (aksi IN ('CREATE', 'UPDATE', 'SUBMIT', 'RETURN', 'VALIDATE', 'DELETE'))
);

CREATE INDEX IF NOT EXISTS idx_evaluasi_log_evaluasi_snapshot
  ON public.evaluasi_kinerja_log(id_evaluasi_snapshot);

-- 4. Keamanan RLS & pembatasan hak akses minimum (least privilege) untuk service_role.
ALTER TABLE public.evaluasi_kinerja ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evaluasi_kinerja_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.evaluasi_kinerja FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.evaluasi_kinerja_log FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.evaluasi_kinerja TO service_role;
GRANT SELECT ON TABLE public.evaluasi_kinerja_log TO service_role;

-- 5. Tambah duty kpi:validate pada siklus penggajian untuk HR_PAYROLL_STAFF (tanpa role baru & tanpa SYSTEM_ADMIN).
DO $$
DECLARE
  v_id_duty INT;
  v_id_assignment INT;
BEGIN
  SELECT id_duty
  INTO v_id_duty
  FROM public.duties
  WHERE kode_duty = 'kpi:validate'
    AND siklus = 'penggajian';

  IF v_id_duty IS NULL THEN
    INSERT INTO public.duties (kode_duty, nama_duty, deskripsi_duty, siklus)
    VALUES (
      'kpi:validate',
      'Validasi evaluasi kinerja',
      'Memvalidasi atau mengembalikan hasil evaluasi kinerja dari atasan langsung',
      'penggajian'
    )
    RETURNING id_duty INTO v_id_duty;
  END IF;

  -- Berikan duty hanya ke role HR_PAYROLL_STAFF (id_role = 4).
  IF NOT EXISTS (
    SELECT 1
    FROM public.role_duties
    WHERE id_role = 4
      AND id_duty = v_id_duty
  ) THEN
    INSERT INTO public.role_duties (id_role, id_duty)
    VALUES (4, v_id_duty);
  END IF;

  -- Sinkronkan assignment_duties untuk seluruh user HR_PAYROLL_STAFF yang memiliki assignment aktif pada siklus penggajian.
  FOR v_id_assignment IN
    SELECT ca.id_assignment
    FROM public.cycle_assignments ca
    JOIN public.users u ON u.id_user = ca.id_user
    WHERE ca.siklus = 'penggajian'
      AND ca.is_active = TRUE
      AND u.id_role = 4
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM public.assignment_duties
      WHERE id_assignment = v_id_assignment
        AND id_duty = v_id_duty
        AND siklus = 'penggajian'
    ) THEN
      INSERT INTO public.assignment_duties (id_assignment, id_duty, siklus)
      VALUES (v_id_assignment, v_id_duty, 'penggajian');
    END IF;
  END LOOP;
END $$;

-- 6. RPC Transaksi Atomik UC-10 (seluruh RPC memverifikasi p_id_aktor_user & p_id_aktor_karyawan).

CREATE OR REPLACE FUNCTION public.create_evaluasi_atomic(
  p_id_aktor_user INT,
  p_id_aktor_karyawan INT,
  p_id_karyawan INT,
  p_periode_evaluasi TEXT,
  p_skor_kinerja NUMERIC,
  p_keterangan_evaluasi TEXT
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id_atasan INT;
  v_id_evaluasi BIGINT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users
    WHERE id_user = p_id_aktor_user AND is_active = TRUE
  ) THEN
    RAISE EXCEPTION 'User aktor tidak ditemukan atau tidak aktif';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.karyawan
    WHERE id_karyawan = p_id_aktor_karyawan AND id_user = p_id_aktor_user
  ) THEN
    RAISE EXCEPTION 'Identitas karyawan aktor tidak sesuai dengan user yang login';
  END IF;

  IF p_id_karyawan = p_id_aktor_karyawan THEN
    RAISE EXCEPTION 'Atasan tidak diperbolehkan menilai dirinya sendiri';
  END IF;

  SELECT id_atasan INTO v_id_atasan
  FROM public.karyawan
  WHERE id_karyawan = p_id_karyawan;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data karyawan target tidak ditemukan';
  END IF;

  IF v_id_atasan IS DISTINCT FROM p_id_aktor_karyawan THEN
    RAISE EXCEPTION 'Anda bukan atasan langsung dari karyawan ini';
  END IF;

  INSERT INTO public.evaluasi_kinerja (
    id_karyawan,
    id_penilai,
    periode_evaluasi,
    skor_kinerja,
    keterangan_evaluasi,
    status,
    tgl_dinilai
  )
  VALUES (
    p_id_karyawan,
    p_id_aktor_karyawan,
    BTRIM(p_periode_evaluasi),
    p_skor_kinerja,
    p_keterangan_evaluasi,
    'Draft',
    NOW()
  )
  RETURNING id_evaluasi INTO v_id_evaluasi;

  INSERT INTO public.evaluasi_kinerja_log (
    id_evaluasi,
    id_evaluasi_snapshot,
    id_karyawan_target,
    periode_evaluasi,
    id_aktor_karyawan,
    id_aktor_user,
    aksi,
    status_sebelum,
    status_sesudah,
    catatan
  )
  VALUES (
    v_id_evaluasi,
    v_id_evaluasi,
    p_id_karyawan,
    BTRIM(p_periode_evaluasi),
    p_id_aktor_karyawan,
    p_id_aktor_user,
    'CREATE',
    NULL,
    'Draft',
    'Evaluasi Draft dibuat oleh penilai'
  );

  RETURN v_id_evaluasi;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_evaluasi_atomic(
  p_id_aktor_user INT,
  p_id_aktor_karyawan INT,
  p_id_evaluasi BIGINT,
  p_set_skor_kinerja BOOLEAN,
  p_skor_kinerja NUMERIC,
  p_set_keterangan_evaluasi BOOLEAN,
  p_keterangan_evaluasi TEXT
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_eval RECORD;
  v_id_atasan INT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users
    WHERE id_user = p_id_aktor_user AND is_active = TRUE
  ) THEN
    RAISE EXCEPTION 'User aktor tidak ditemukan atau tidak aktif';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.karyawan
    WHERE id_karyawan = p_id_aktor_karyawan AND id_user = p_id_aktor_user
  ) THEN
    RAISE EXCEPTION 'Identitas karyawan aktor tidak sesuai dengan user yang login';
  END IF;

  SELECT * INTO v_eval
  FROM public.evaluasi_kinerja
  WHERE id_evaluasi = p_id_evaluasi
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data evaluasi kinerja tidak ditemukan';
  END IF;

  IF v_eval.status NOT IN ('Draft', 'Returned') THEN
    RAISE EXCEPTION 'Evaluasi dengan status % tidak dapat diubah', v_eval.status;
  END IF;

  SELECT id_atasan INTO v_id_atasan
  FROM public.karyawan
  WHERE id_karyawan = v_eval.id_karyawan;

  IF v_eval.id_penilai IS DISTINCT FROM p_id_aktor_karyawan
     OR v_id_atasan IS DISTINCT FROM p_id_aktor_karyawan THEN
    RAISE EXCEPTION 'Hanya penilai asli yang masih menjadi atasan langsung yang dapat mengubah evaluasi ini';
  END IF;

  UPDATE public.evaluasi_kinerja
  SET
    skor_kinerja = CASE
      WHEN p_set_skor_kinerja THEN p_skor_kinerja
      ELSE skor_kinerja
    END,
    keterangan_evaluasi = CASE
      WHEN p_set_keterangan_evaluasi THEN p_keterangan_evaluasi
      ELSE keterangan_evaluasi
    END,
    tgl_dinilai = NOW()
  WHERE id_evaluasi = p_id_evaluasi;

  INSERT INTO public.evaluasi_kinerja_log (
    id_evaluasi,
    id_evaluasi_snapshot,
    id_karyawan_target,
    periode_evaluasi,
    id_aktor_karyawan,
    id_aktor_user,
    aksi,
    status_sebelum,
    status_sesudah,
    catatan
  )
  VALUES (
    p_id_evaluasi,
    p_id_evaluasi,
    v_eval.id_karyawan,
    v_eval.periode_evaluasi,
    p_id_aktor_karyawan,
    p_id_aktor_user,
    'UPDATE',
    v_eval.status,
    v_eval.status,
    'Perubahan penilaian oleh penilai'
  );

  RETURN p_id_evaluasi;
END;
$$;

CREATE OR REPLACE FUNCTION public.transition_evaluasi_status_atomic(
  p_id_aktor_user INT,
  p_id_aktor_karyawan INT,
  p_id_evaluasi BIGINT,
  p_aksi TEXT,
  p_catatan TEXT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_eval RECORD;
  v_id_atasan INT;
  v_new_status VARCHAR(30);
  v_audit_catatan TEXT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users
    WHERE id_user = p_id_aktor_user AND is_active = TRUE
  ) THEN
    RAISE EXCEPTION 'User aktor tidak ditemukan atau tidak aktif';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.karyawan
    WHERE id_karyawan = p_id_aktor_karyawan AND id_user = p_id_aktor_user
  ) THEN
    RAISE EXCEPTION 'Identitas karyawan aktor tidak sesuai dengan user yang login';
  END IF;

  SELECT * INTO v_eval
  FROM public.evaluasi_kinerja
  WHERE id_evaluasi = p_id_evaluasi
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data evaluasi kinerja tidak ditemukan';
  END IF;

  IF p_aksi = 'SUBMIT' THEN
    IF v_eval.status NOT IN ('Draft', 'Returned') THEN
      RAISE EXCEPTION 'Hanya evaluasi berstatus Draft atau Returned yang dapat disubmit';
    END IF;

    IF v_eval.skor_kinerja IS NULL THEN
      RAISE EXCEPTION 'Skor kinerja wajib diisi sebelum evaluasi disubmit ke HR';
    END IF;

    SELECT id_atasan INTO v_id_atasan
    FROM public.karyawan
    WHERE id_karyawan = v_eval.id_karyawan;

    IF v_eval.id_penilai IS DISTINCT FROM p_id_aktor_karyawan
       OR v_id_atasan IS DISTINCT FROM p_id_aktor_karyawan THEN
      RAISE EXCEPTION 'Hanya penilai asli yang masih menjadi atasan langsung yang dapat melakukan submit';
    END IF;

    v_new_status := 'Submitted';
    v_audit_catatan := 'Evaluasi disubmit ke HR untuk validasi';

    -- Bersihkan catatan_validasi_hr dan id_validator_hr pada data aktif saat submit ulang;
    -- riwayat pengembalian dan validator sebelumnya tetap tersimpan di evaluasi_kinerja_log.
    UPDATE public.evaluasi_kinerja
    SET
      status = v_new_status,
      id_validator_hr = NULL,
      catatan_validasi_hr = NULL,
      tgl_disubmit = NOW()
    WHERE id_evaluasi = p_id_evaluasi;

  ELSIF p_aksi IN ('RETURN', 'VALIDATE') THEN
    -- Defense-in-depth: pastikan aktor benar-benar HR_PAYROLL_STAFF dengan assignment & duty kpi:validate aktif.
    IF NOT EXISTS (
      SELECT 1
      FROM public.users u
      JOIN public.roles r ON r.id_role = u.id_role
      JOIN public.role_duties rd ON rd.id_role = r.id_role
      JOIN public.duties d ON d.id_duty = rd.id_duty
      JOIN public.cycle_assignments ca ON ca.id_user = u.id_user
      JOIN public.assignment_duties ad
        ON ad.id_assignment = ca.id_assignment
       AND ad.id_duty = d.id_duty
       AND ad.siklus = 'penggajian'
      WHERE u.id_user = p_id_aktor_user
        AND u.is_active = TRUE
        AND r.kode_role = 'HR_PAYROLL_STAFF'
        AND d.kode_duty = 'kpi:validate'
        AND d.siklus = 'penggajian'
        AND ca.siklus = 'penggajian'
        AND ca.is_active = TRUE
    ) THEN
      RAISE EXCEPTION 'Aktor tidak memiliki otorisasi HR_PAYROLL_STAFF (kpi:validate) yang aktif';
    END IF;

    IF v_eval.status <> 'Submitted' THEN
      RAISE EXCEPTION 'Hanya evaluasi berstatus Submitted yang dapat diproses oleh HR';
    END IF;

    IF v_eval.id_karyawan = p_id_aktor_karyawan THEN
      RAISE EXCEPTION 'Validator tidak diperbolehkan memproses evaluasi miliknya sendiri';
    END IF;

    IF p_aksi = 'RETURN' THEN
      IF NULLIF(BTRIM(p_catatan), '') IS NULL THEN
        RAISE EXCEPTION 'Catatan pengembalian wajib diisi oleh HR';
      END IF;

      v_new_status := 'Returned';
      v_audit_catatan := BTRIM(p_catatan);

      UPDATE public.evaluasi_kinerja
      SET
        status = v_new_status,
        id_validator_hr = p_id_aktor_karyawan,
        catatan_validasi_hr = BTRIM(p_catatan)
      WHERE id_evaluasi = p_id_evaluasi;
    ELSE
      v_new_status := 'Validated_HR';
      v_audit_catatan := COALESCE(
        NULLIF(BTRIM(p_catatan), ''),
        'Evaluasi divalidasi oleh HR Payroll'
      );

      UPDATE public.evaluasi_kinerja
      SET
        status = v_new_status,
        id_validator_hr = p_id_aktor_karyawan,
        catatan_validasi_hr = NULLIF(BTRIM(p_catatan), ''),
        tgl_divalidasi = NOW()
      WHERE id_evaluasi = p_id_evaluasi;
    END IF;

  ELSE
    RAISE EXCEPTION 'Aksi transisi evaluasi tidak dikenal: %', p_aksi;
  END IF;

  INSERT INTO public.evaluasi_kinerja_log (
    id_evaluasi,
    id_evaluasi_snapshot,
    id_karyawan_target,
    periode_evaluasi,
    id_aktor_karyawan,
    id_aktor_user,
    aksi,
    status_sebelum,
    status_sesudah,
    catatan
  )
  VALUES (
    p_id_evaluasi,
    p_id_evaluasi,
    v_eval.id_karyawan,
    v_eval.periode_evaluasi,
    p_id_aktor_karyawan,
    p_id_aktor_user,
    p_aksi,
    v_eval.status,
    v_new_status,
    v_audit_catatan
  );

  RETURN p_id_evaluasi;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_evaluasi_atomic(
  p_id_aktor_user INT,
  p_id_aktor_karyawan INT,
  p_id_evaluasi BIGINT
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_eval RECORD;
  v_id_atasan INT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users
    WHERE id_user = p_id_aktor_user AND is_active = TRUE
  ) THEN
    RAISE EXCEPTION 'User aktor tidak ditemukan atau tidak aktif';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.karyawan
    WHERE id_karyawan = p_id_aktor_karyawan AND id_user = p_id_aktor_user
  ) THEN
    RAISE EXCEPTION 'Identitas karyawan aktor tidak sesuai dengan user yang login';
  END IF;

  SELECT * INTO v_eval
  FROM public.evaluasi_kinerja
  WHERE id_evaluasi = p_id_evaluasi
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data evaluasi kinerja tidak ditemukan';
  END IF;

  IF v_eval.status <> 'Draft' THEN
    RAISE EXCEPTION 'Hanya evaluasi berstatus Draft yang dapat dihapus';
  END IF;

  SELECT id_atasan INTO v_id_atasan
  FROM public.karyawan
  WHERE id_karyawan = v_eval.id_karyawan;

  IF v_eval.id_penilai IS DISTINCT FROM p_id_aktor_karyawan
     OR v_id_atasan IS DISTINCT FROM p_id_aktor_karyawan THEN
    RAISE EXCEPTION 'Hanya penilai asli yang masih menjadi atasan langsung yang dapat menghapus evaluasi ini';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.penggajian
    WHERE id_evaluasi = p_id_evaluasi
  ) THEN
    RAISE EXCEPTION 'Evaluasi kinerja tidak bisa dihapus karena sudah terhubung ke data penggajian';
  END IF;

  -- Catat log DELETE sebelum menghapus baris Draft (id_evaluasi = NULL, snapshot tetap tersimpan).
  INSERT INTO public.evaluasi_kinerja_log (
    id_evaluasi,
    id_evaluasi_snapshot,
    id_karyawan_target,
    periode_evaluasi,
    id_aktor_karyawan,
    id_aktor_user,
    aksi,
    status_sebelum,
    status_sesudah,
    catatan
  )
  VALUES (
    NULL,
    p_id_evaluasi,
    v_eval.id_karyawan,
    v_eval.periode_evaluasi,
    p_id_aktor_karyawan,
    p_id_aktor_user,
    'DELETE',
    v_eval.status,
    NULL,
    'Evaluasi Draft dihapus oleh penilai'
  );

  DELETE FROM public.evaluasi_kinerja
  WHERE id_evaluasi = p_id_evaluasi;

  RETURN p_id_evaluasi;
END;
$$;

-- 7. Batasi hak akses eksekusi seluruh RPC UC-10 hanya untuk service_role.
REVOKE ALL ON FUNCTION public.create_evaluasi_atomic(INT, INT, INT, TEXT, NUMERIC, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_evaluasi_atomic(INT, INT, INT, TEXT, NUMERIC, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.update_evaluasi_atomic(INT, INT, BIGINT, BOOLEAN, NUMERIC, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_evaluasi_atomic(INT, INT, BIGINT, BOOLEAN, NUMERIC, BOOLEAN, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.transition_evaluasi_status_atomic(INT, INT, BIGINT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_evaluasi_status_atomic(INT, INT, BIGINT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.delete_evaluasi_atomic(INT, INT, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_evaluasi_atomic(INT, INT, BIGINT) TO service_role;

COMMIT;
