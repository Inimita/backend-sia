-- 024: Siklus penggajian sesuai revisi
--   1. Manajer penggajian menyetujui periode sekaligus memposting jurnal akrual
--      (Beban Gaji / Utang Gaji, Utang PPh 21, Utang BPJS) ke Jurnal Umum & Buku Besar.
--      Status penggajian menjadi Approved_Finance (= "Menunggu Pencairan").
--   2. Finance mencairkan gaji: jurnal pembayaran (Utang Gaji / Kas) ikut diposting,
--      slip gaji terbit, status menjadi Paid_Bank.
--   3. Pengaman data: akun jurnal penggajian, FK akun, transisi status, slip & jurnal
--      hanya setelah tahap yang benar, RLS ketat, has_duty() sesuai skema users.
--
-- Bergantung pada migration 020 (create_jurnal_atomic, post_jurnal_atomic).
-- Akun dicari berdasarkan akun_kode (bukan akun_id) agar aman dijalankan setelah
-- seed akun siklus lain (mis. 023_revenue_so_fields_and_journals_seed.sql).
-- Aman dijalankan ulang (idempotent).

BEGIN;

-- ── Akun jurnal penggajian ─────────────────────────────────────────────
-- Sinkronkan sequence lebih dulu: akun lama pernah diisi dengan akun_id eksplisit.
SELECT setval(pg_get_serial_sequence('public.akun', 'akun_id'),
              GREATEST((SELECT COALESCE(MAX(akun_id), 1) FROM public.akun), 1));

INSERT INTO public.akun (akun_kode, akun_nama, grup_akun_id, saldo_normal)
SELECT v.kode, v.nama,
       COALESCE((SELECT a.grup_akun_id FROM public.akun a WHERE a.akun_kode LIKE v.prefix || '%' ORDER BY a.akun_id LIMIT 1),
                (SELECT MIN(grup_akun_id) FROM public.grup_akun)),
       v.saldo
FROM (VALUES
  ('5103', 'Beban Gaji & Tunjangan', '5', 'Debit'),
  ('5104', 'Beban BPJS Perusahaan',  '5', 'Debit'),
  ('2102', 'Utang Gaji',             '2', 'Kredit'),
  ('2103', 'Utang PPh Pasal 21',     '2', 'Kredit'),
  ('2104', 'Utang Iuran BPJS',       '2', 'Kredit')
) AS v(kode, nama, prefix, saldo)
WHERE NOT EXISTS (SELECT 1 FROM public.akun a WHERE a.akun_kode = v.kode);

SELECT setval(pg_get_serial_sequence('public.akun', 'akun_id'),
              (SELECT MAX(akun_id) FROM public.akun));

CREATE OR REPLACE FUNCTION public.akun_id_by_kode(p_kode TEXT) RETURNS INT
LANGUAGE sql STABLE SET search_path = public AS $f$
  SELECT akun_id FROM public.akun WHERE akun_kode = p_kode ORDER BY akun_id LIMIT 1
$f$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_jurnal_penggajian_akun') THEN
    ALTER TABLE public.jurnal_penggajian
      ADD CONSTRAINT fk_jurnal_penggajian_akun FOREIGN KEY (akun_id)
      REFERENCES public.akun (akun_id) ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_karyawan_departemen') THEN
    ALTER TABLE public.karyawan
      ADD CONSTRAINT fk_karyawan_departemen FOREIGN KEY (id_departemen)
      REFERENCES public.departemen (id_departemen) ON UPDATE CASCADE ON DELETE SET NULL;
  END IF;
END $$;

ALTER TABLE public.penggajian DROP CONSTRAINT IF EXISTS uq_penggajian_periode;

-- ── Pengaman alur status, slip, dan jurnal ─────────────────────────────
CREATE OR REPLACE FUNCTION public.guard_penggajian_status() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public' AS $f$
BEGIN
  IF tg_op = 'UPDATE' AND new.status IS DISTINCT FROM old.status THEN
    IF NOT ((old.status = 'Draft_HRD' AND new.status = 'Approved_Finance')
         OR (old.status = 'Approved_Finance' AND new.status IN ('Draft_HRD', 'Paid_Bank'))) THEN
      RAISE EXCEPTION 'Perubahan status penggajian % -> % tidak diizinkan', old.status, new.status;
    END IF;
  END IF;
  IF new.status = 'Paid_Bank' AND new.tgl_bayar IS NULL THEN
    RAISE EXCEPTION 'Penggajian Paid_Bank wajib memiliki tgl_bayar';
  END IF;
  IF tg_op = 'UPDATE' AND old.status = 'Paid_Bank'
     AND (new.gaji_pokok, new.total_tunjangan, new.upah_lembur, new.total_potongan, new.gaji_kotor, new.gaji_bersih)
         IS DISTINCT FROM
         (old.gaji_pokok, old.total_tunjangan, old.upah_lembur, old.total_potongan, old.gaji_kotor, old.gaji_bersih) THEN
    RAISE EXCEPTION 'Nominal penggajian yang sudah dibayar tidak boleh diubah';
  END IF;
  RETURN new;
END $f$;

DROP TRIGGER IF EXISTS trg_guard_penggajian_status ON public.penggajian;
CREATE TRIGGER trg_guard_penggajian_status BEFORE INSERT OR UPDATE ON public.penggajian
  FOR EACH ROW EXECUTE FUNCTION public.guard_penggajian_status();

CREATE OR REPLACE FUNCTION public.guard_slip_gaji() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public' AS $f$
DECLARE v_status TEXT;
BEGIN
  SELECT status INTO v_status FROM public.penggajian WHERE id_penggajian = new.id_penggajian;
  IF v_status IS DISTINCT FROM 'Paid_Bank' THEN
    RAISE EXCEPTION 'Slip gaji hanya boleh diterbitkan setelah penggajian dibayar (status sekarang: %)', v_status;
  END IF;
  RETURN new;
END $f$;

DROP TRIGGER IF EXISTS trg_guard_slip_gaji ON public.slip_gaji;
CREATE TRIGGER trg_guard_slip_gaji BEFORE INSERT OR UPDATE ON public.slip_gaji
  FOR EACH ROW EXECUTE FUNCTION public.guard_slip_gaji();

CREATE OR REPLACE FUNCTION public.guard_jurnal_penggajian() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public' AS $f$
DECLARE v_status TEXT;
BEGIN
  SELECT status INTO v_status FROM public.penggajian WHERE id_penggajian = new.id_penggajian;
  IF v_status NOT IN ('Approved_Finance', 'Paid_Bank') THEN
    RAISE EXCEPTION 'Jurnal penggajian hanya boleh dibuat setelah penggajian disetujui (status sekarang: %)', v_status;
  END IF;
  RETURN new;
END $f$;

DROP TRIGGER IF EXISTS trg_guard_jurnal_penggajian ON public.jurnal_penggajian;
CREATE TRIGGER trg_guard_jurnal_penggajian BEFORE INSERT OR UPDATE ON public.jurnal_penggajian
  FOR EACH ROW EXECUTE FUNCTION public.guard_jurnal_penggajian();

-- ── Persetujuan manajer + posting jurnal akrual ────────────────────────
CREATE OR REPLACE FUNCTION public.approve_penggajian_atomic(
  p_id_penggajian BIGINT,
  p_actor_id BIGINT,
  p_tgl_jurnal DATE,
  p_akun_beban_gaji INT DEFAULT NULL,
  p_akun_utang_gaji INT DEFAULT NULL,
  p_akun_utang_pph21 INT DEFAULT NULL,
  p_akun_utang_potongan INT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.penggajian;
  v_pph21 NUMERIC(18, 2);
  v_potongan_lain NUMERIC(18, 2);
  v_details JSONB;
  v_jurnal_id BIGINT;
  v_tgl DATE := COALESCE(p_tgl_jurnal, (NOW() AT TIME ZONE 'Asia/Jakarta')::DATE);
BEGIN
  p_akun_beban_gaji := COALESCE(p_akun_beban_gaji, public.akun_id_by_kode('5103'));
  p_akun_utang_gaji := COALESCE(p_akun_utang_gaji, public.akun_id_by_kode('2102'));
  p_akun_utang_pph21 := COALESCE(p_akun_utang_pph21, public.akun_id_by_kode('2103'));
  p_akun_utang_potongan := COALESCE(p_akun_utang_potongan, public.akun_id_by_kode('2104'));
  SELECT * INTO v_row FROM public.penggajian WHERE id_penggajian = p_id_penggajian FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data penggajian tidak ditemukan';
  END IF;
  IF v_row.status <> 'Draft_HRD' THEN
    RAISE EXCEPTION 'Penggajian tidak dalam status Draft_HRD';
  END IF;
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'Penyetuju wajib diisi';
  END IF;
  IF v_row.user_id IS NOT NULL AND v_row.user_id = p_actor_id THEN
    RAISE EXCEPTION 'Penyetuju tidak boleh sama dengan pembuat draft gaji';
  END IF;

  SELECT
    COALESCE(SUM(jumlah) FILTER (WHERE LOWER(REGEXP_REPLACE(BTRIM(jenis), '\s+', ' ', 'g')) IN ('pph pasal 21', 'pph 21', 'pph21')), 0),
    COALESCE(SUM(jumlah) FILTER (WHERE LOWER(REGEXP_REPLACE(BTRIM(jenis), '\s+', ' ', 'g')) NOT IN ('pph pasal 21', 'pph 21', 'pph21')), 0)
  INTO v_pph21, v_potongan_lain
  FROM public.potongan WHERE id_penggajian = p_id_penggajian;

  IF v_row.gaji_kotor <> v_row.gaji_bersih + v_pph21 + v_potongan_lain THEN
    RAISE EXCEPTION 'Rincian potongan tidak sesuai selisih gaji kotor dan gaji bersih; hitung ulang draft gaji';
  END IF;
  IF v_row.gaji_kotor <= 0 THEN
    RAISE EXCEPTION 'Gaji kotor harus lebih dari 0';
  END IF;

  UPDATE public.penggajian SET status = 'Approved_Finance' WHERE id_penggajian = p_id_penggajian;

  SELECT jsonb_agg(l ORDER BY l.urut) INTO v_details
  FROM (
    SELECT 1 AS urut, p_akun_beban_gaji AS akun_id, v_row.gaji_kotor AS debit, 0::NUMERIC AS kredit
    UNION ALL SELECT 2, p_akun_utang_gaji, 0, v_row.gaji_bersih WHERE v_row.gaji_bersih > 0
    UNION ALL SELECT 3, p_akun_utang_pph21, 0, v_pph21 WHERE v_pph21 > 0
    UNION ALL SELECT 4, p_akun_utang_potongan, 0, v_potongan_lain WHERE v_potongan_lain > 0
  ) l;

  INSERT INTO public.jurnal_penggajian (id_penggajian, akun_id, tgl_jurnal, debit, kredit, status_posting)
  SELECT p_id_penggajian, (e->>'akun_id')::BIGINT, v_tgl, (e->>'debit')::NUMERIC, (e->>'kredit')::NUMERIC, 'Posted'
  FROM jsonb_array_elements(v_details) e;

  v_jurnal_id := public.create_jurnal_atomic(
    'penggajian', v_tgl,
    format('Akrual gaji %s periode %s/%s (penggajian #%s)',
      (SELECT nama_karyawan FROM public.karyawan WHERE id_karyawan = v_row.id_karyawan),
      v_row.bulan_periode, v_row.tahun_periode, p_id_penggajian),
    'PENGGAJIAN_AKRUAL', p_id_penggajian, p_actor_id,
    (SELECT jsonb_agg(e - 'urut') FROM jsonb_array_elements(v_details) e)
  );
  PERFORM public.post_jurnal_atomic(v_jurnal_id, 'penggajian', p_actor_id);

  INSERT INTO public.laporan_penggajian (id_jurnal, id_penggajian, id_karyawan, jenis_laporan, laporan_deskripsi, bulan_periode, tahun_periode)
  VALUES (
    (SELECT MIN(id_jurnal) FROM public.jurnal_penggajian WHERE id_penggajian = p_id_penggajian),
    p_id_penggajian, v_row.id_karyawan, 'Akrual Gaji',
    format('Persetujuan & posting jurnal akrual (jurnal umum #%s)', v_jurnal_id),
    v_row.bulan_periode, v_row.tahun_periode
  );

  RETURN v_jurnal_id;
END;
$$;

-- ── Pencairan oleh finance + posting jurnal pembayaran ─────────────────
CREATE OR REPLACE FUNCTION public.pay_penggajian_atomic(
  p_id_penggajian BIGINT,
  p_actor_id BIGINT,
  p_tgl_bayar DATE,
  p_akun_utang_gaji INT DEFAULT NULL,
  p_akun_kas_bank INT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.penggajian;
  v_tgl DATE := COALESCE(p_tgl_bayar, (NOW() AT TIME ZONE 'Asia/Jakarta')::DATE);
  v_jurnal_id BIGINT;
  v_no_slip TEXT;
BEGIN
  p_akun_utang_gaji := COALESCE(p_akun_utang_gaji, public.akun_id_by_kode('2102'));
  p_akun_kas_bank := COALESCE(p_akun_kas_bank, public.akun_id_by_kode('1101'));
  SELECT * INTO v_row FROM public.penggajian WHERE id_penggajian = p_id_penggajian FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data penggajian tidak ditemukan';
  END IF;
  IF v_row.status <> 'Approved_Finance' THEN
    RAISE EXCEPTION 'Penggajian harus disetujui manajer terlebih dahulu';
  END IF;
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'Pelaku pencairan wajib diisi';
  END IF;
  IF v_row.gaji_bersih <= 0 THEN
    RAISE EXCEPTION 'Gaji bersih harus lebih dari 0';
  END IF;

  UPDATE public.penggajian SET status = 'Paid_Bank', tgl_bayar = v_tgl WHERE id_penggajian = p_id_penggajian;

  v_no_slip := format('SLIP-%s%s-%s', v_row.tahun_periode, lpad(v_row.bulan_periode::TEXT, 2, '0'), lpad(p_id_penggajian::TEXT, 4, '0'));
  INSERT INTO public.slip_gaji (id_penggajian, no_slip, tgl_terbit)
  VALUES (p_id_penggajian, v_no_slip, v_tgl)
  ON CONFLICT (id_penggajian) DO UPDATE SET tgl_terbit = EXCLUDED.tgl_terbit;

  INSERT INTO public.jurnal_penggajian (id_penggajian, akun_id, tgl_jurnal, debit, kredit, status_posting)
  VALUES
    (p_id_penggajian, p_akun_utang_gaji, v_tgl, v_row.gaji_bersih, 0, 'Posted'),
    (p_id_penggajian, p_akun_kas_bank, v_tgl, 0, v_row.gaji_bersih, 'Posted');

  v_jurnal_id := public.create_jurnal_atomic(
    'penggajian', v_tgl,
    format('Pencairan gaji %s periode %s/%s (%s)',
      (SELECT nama_karyawan FROM public.karyawan WHERE id_karyawan = v_row.id_karyawan),
      v_row.bulan_periode, v_row.tahun_periode, v_no_slip),
    'PENGGAJIAN_PEMBAYARAN', p_id_penggajian, p_actor_id,
    jsonb_build_array(
      jsonb_build_object('akun_id', p_akun_utang_gaji, 'debit', v_row.gaji_bersih, 'kredit', 0),
      jsonb_build_object('akun_id', p_akun_kas_bank, 'debit', 0, 'kredit', v_row.gaji_bersih)
    )
  );
  PERFORM public.post_jurnal_atomic(v_jurnal_id, 'penggajian', p_actor_id);

  INSERT INTO public.laporan_penggajian (id_jurnal, id_penggajian, id_karyawan, jenis_laporan, laporan_deskripsi, bulan_periode, tahun_periode)
  VALUES (
    (SELECT MAX(id_jurnal) FROM public.jurnal_penggajian WHERE id_penggajian = p_id_penggajian),
    p_id_penggajian, v_row.id_karyawan, 'Pembayaran Gaji',
    format('Pembayaran gaji periode %s/%s (%s, jurnal umum #%s)', v_row.bulan_periode, v_row.tahun_periode, v_no_slip, v_jurnal_id),
    v_row.bulan_periode, v_row.tahun_periode
  );

  RETURN v_jurnal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_penggajian_atomic(BIGINT, BIGINT, DATE, INT, INT, INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_penggajian_atomic(BIGINT, BIGINT, DATE, INT, INT, INT, INT) TO service_role;
REVOKE ALL ON FUNCTION public.pay_penggajian_atomic(BIGINT, BIGINT, DATE, INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pay_penggajian_atomic(BIGINT, BIGINT, DATE, INT, INT) TO service_role;

-- ── Hak: manajer penggajian memposting jurnal saat menyetujui ──────────
INSERT INTO public.role_duties (id_role, id_duty)
SELECT r.id_role, d.id_duty
FROM public.roles r
JOIN public.duties d ON d.siklus = 'penggajian' AND d.kode_duty = 'journals:post'
WHERE r.kode_role = 'MANAGER_APPROVER'
  AND NOT EXISTS (SELECT 1 FROM public.role_duties x WHERE x.id_role = r.id_role AND x.id_duty = d.id_duty);

-- ── RLS ketat: backend memakai service_role ────────────────────────────
DROP POLICY IF EXISTS allow_authenticated_all_penggajian ON public.penggajian;
DROP POLICY IF EXISTS allow_authenticated_all_tunjangan ON public.tunjangan;
DROP POLICY IF EXISTS allow_authenticated_all_potongan ON public.potongan;
DROP POLICY IF EXISTS allow_authenticated_all_slip_gaji ON public.slip_gaji;
DROP POLICY IF EXISTS allow_authenticated_all_jurnal_penggajian ON public.jurnal_penggajian;
DROP POLICY IF EXISTS allow_authenticated_all_absensi ON public.absensi;
DROP POLICY IF EXISTS allow_authenticated_all_lembur ON public.lembur;
DROP POLICY IF EXISTS allow_authenticated_all_cuti_izin ON public.cuti_izin;
DROP POLICY IF EXISTS allow_authenticated_all_evaluasi_kinerja ON public.evaluasi_kinerja;
DROP POLICY IF EXISTS allow_authenticated_all_laporan_penggajian ON public.laporan_penggajian;

-- ── has_duty() sesuai skema users / cycle_assignments / assignment_duties ─
-- Hanya dibuat ulang bila tipe cycle_id_enum ada (skema RLS lama).
DO $do$
BEGIN
  IF to_regtype('public.cycle_id_enum') IS NOT NULL THEN
    EXECUTE $f$
      CREATE OR REPLACE FUNCTION public.has_duty(p_cycle public.cycle_id_enum, p_duty text) RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $b$
        SELECT EXISTS (
          SELECT 1 FROM public.users u
          JOIN public.cycle_assignments ca ON ca.id_user = u.id_user AND ca.is_active
          JOIN public.assignment_duties ad ON ad.id_assignment = ca.id_assignment
          JOIN public.duties d ON d.id_duty = ad.id_duty
          WHERE u.auth_user_id = auth.uid() AND COALESCE(u.is_active, true)
            AND ca.siklus = p_cycle::text AND d.kode_duty = p_duty)
      $b$;
    $f$;
  END IF;
END
$do$;

COMMIT;
