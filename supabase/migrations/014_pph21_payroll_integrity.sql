-- Migrasi 014: Integritas Database Penggajian & Dukungan Masa Pajak Terakhir PPh 21
-- CATATAN: File ini disiapkan untuk ditinjau dan disetujui sebelum dijalankan di Supabase.

-- 1. Tambah kolom tanggal_keluar pada tabel karyawan untuk mendeteksi masa pajak terakhir
--    bagi pegawai yang berhenti bekerja di tengah tahun (PMK 168/2023).
ALTER TABLE public.karyawan
  ADD COLUMN IF NOT EXISTS tanggal_keluar DATE NULL;

-- 2. Cegah duplikasi payroll untuk karyawan dan periode yang sama di level database.
--    Jika constraint dengan nama sama sudah ada tetapi definisinya berbeda, hentikan migrasi.
DO $$
DECLARE
  v_constraint_def TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid)
  INTO v_constraint_def
  FROM pg_constraint
  WHERE conname = 'uq_penggajian_karyawan_periode'
    AND conrelid = 'public.penggajian'::regclass;

  IF v_constraint_def IS NULL THEN
    ALTER TABLE public.penggajian
      ADD CONSTRAINT uq_penggajian_karyawan_periode
      UNIQUE (id_karyawan, bulan_periode, tahun_periode);
  ELSIF v_constraint_def <> 'UNIQUE (id_karyawan, bulan_periode, tahun_periode)' THEN
    RAISE EXCEPTION
      'Constraint uq_penggajian_karyawan_periode sudah ada pada public.penggajian tetapi definisinya berbeda: % (diharapkan: UNIQUE (id_karyawan, bulan_periode, tahun_periode))',
      v_constraint_def;
  END IF;
END $$;

-- 3. Fungsi RPC transaksi atomik untuk membuat data penggajian beserta detail tunjangan & potongan.
--    Jika salah satu insert gagal, seluruh transaksi otomatis di-rollback oleh PostgreSQL.
CREATE OR REPLACE FUNCTION public.create_penggajian_atomic(
  p_id_karyawan BIGINT,
  p_id_evaluasi BIGINT,
  p_user_id BIGINT,
  p_bulan_periode INT,
  p_tahun_periode INT,
  p_gaji_pokok NUMERIC,
  p_total_tunjangan NUMERIC,
  p_upah_lembur NUMERIC,
  p_total_potongan NUMERIC,
  p_gaji_kotor NUMERIC,
  p_gaji_bersih NUMERIC,
  p_status TEXT,
  p_tunjangan JSONB DEFAULT '[]'::JSONB,
  p_potongan JSONB DEFAULT '[]'::JSONB
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id_penggajian BIGINT;
  v_item JSONB;
BEGIN
  INSERT INTO public.penggajian (
    id_karyawan,
    id_evaluasi,
    user_id,
    bulan_periode,
    tahun_periode,
    gaji_pokok,
    total_tunjangan,
    upah_lembur,
    total_potongan,
    gaji_kotor,
    gaji_bersih,
    status
  )
  VALUES (
    p_id_karyawan,
    p_id_evaluasi,
    p_user_id,
    p_bulan_periode,
    p_tahun_periode,
    p_gaji_pokok,
    p_total_tunjangan,
    p_upah_lembur,
    p_total_potongan,
    p_gaji_kotor,
    p_gaji_bersih,
    COALESCE(NULLIF(BTRIM(p_status), ''), 'Draft_HRD')
  )
  RETURNING id_penggajian INTO v_id_penggajian;

  IF p_tunjangan IS NOT NULL THEN
    IF jsonb_typeof(p_tunjangan) <> 'array' THEN
      RAISE EXCEPTION
        'Parameter p_tunjangan harus berupa JSON array atau SQL NULL (diterima: %)',
        jsonb_typeof(p_tunjangan);
    END IF;

    IF jsonb_array_length(p_tunjangan) > 0 THEN
      FOR v_item IN SELECT * FROM jsonb_array_elements(p_tunjangan)
      LOOP
        IF jsonb_typeof(v_item) <> 'object' THEN
          RAISE EXCEPTION 'Setiap item p_tunjangan harus berupa JSON object';
        END IF;

        IF jsonb_typeof(v_item->'jenis') <> 'string'
           OR NULLIF(BTRIM(v_item->>'jenis'), '') IS NULL THEN
          RAISE EXCEPTION 'Field jenis pada item p_tunjangan wajib berupa string tidak kosong';
        END IF;

        IF jsonb_typeof(v_item->'jumlah') <> 'number'
           OR (v_item->>'jumlah')::NUMERIC < 0 THEN
          RAISE EXCEPTION 'Field jumlah pada item p_tunjangan wajib berupa angka >= 0';
        END IF;

        INSERT INTO public.tunjangan (id_penggajian, jenis, jumlah)
        VALUES (
          v_id_penggajian,
          BTRIM(v_item->>'jenis'),
          (v_item->>'jumlah')::NUMERIC
        );
      END LOOP;
    END IF;
  END IF;

  IF p_potongan IS NOT NULL THEN
    IF jsonb_typeof(p_potongan) <> 'array' THEN
      RAISE EXCEPTION
        'Parameter p_potongan harus berupa JSON array atau SQL NULL (diterima: %)',
        jsonb_typeof(p_potongan);
    END IF;

    IF jsonb_array_length(p_potongan) > 0 THEN
      FOR v_item IN SELECT * FROM jsonb_array_elements(p_potongan)
      LOOP
        IF jsonb_typeof(v_item) <> 'object' THEN
          RAISE EXCEPTION 'Setiap item p_potongan harus berupa JSON object';
        END IF;

        IF jsonb_typeof(v_item->'jenis') <> 'string'
           OR NULLIF(BTRIM(v_item->>'jenis'), '') IS NULL THEN
          RAISE EXCEPTION 'Field jenis pada item p_potongan wajib berupa string tidak kosong';
        END IF;

        IF jsonb_typeof(v_item->'jumlah') <> 'number'
           OR (v_item->>'jumlah')::NUMERIC < 0 THEN
          RAISE EXCEPTION 'Field jumlah pada item p_potongan wajib berupa angka >= 0';
        END IF;

        IF (v_item ? 'keterangan')
           AND jsonb_typeof(v_item->'keterangan') NOT IN ('string', 'null') THEN
          RAISE EXCEPTION 'Field keterangan pada item p_potongan harus berupa string atau NULL';
        END IF;

        INSERT INTO public.potongan (id_penggajian, jenis, keterangan, jumlah)
        VALUES (
          v_id_penggajian,
          BTRIM(v_item->>'jenis'),
          v_item->>'keterangan',
          (v_item->>'jumlah')::NUMERIC
        );
      END LOOP;
    END IF;
  END IF;

  RETURN v_id_penggajian;
END;
$$;

-- 4. Batasi hak akses eksekusi RPC hanya untuk service_role (backend server)
--    agar tidak dapat dipanggil langsung oleh client publik (anon / authenticated).
REVOKE ALL ON FUNCTION public.create_penggajian_atomic(
  BIGINT, BIGINT, BIGINT, INT, INT,
  NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC,
  TEXT, JSONB, JSONB
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_penggajian_atomic(
  BIGINT, BIGINT, BIGINT, INT, INT,
  NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC,
  TEXT, JSONB, JSONB
) TO service_role;
