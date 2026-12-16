-- 020: Laporan pajak (PPN Keluaran + PPh 21) dengan alur pengajuan -> ACC & bayar,
--      serta Jurnal Umum & Buku Besar yang dipisah per siklus.
--
-- Isi migration:
--   A. Jurnal per siklus: kolom jurnal.siklus, anti posting ganda, RPC atomik
--      create_jurnal_atomic dan post_jurnal_atomic.
--   B. Pembayaran PPN Keluaran: tabel pembayaran_ppn + RPC atomik (pola sama dengan 017).
--   C. Jejak persetujuan (ACC) untuk pembayaran PPh 21 dan PPN.
--
-- Migration ini aman dijalankan ulang (idempotent) dan tidak menghapus data.

BEGIN;

-- =====================================================================
-- A. JURNAL UMUM & BUKU BESAR PER SIKLUS
-- =====================================================================

ALTER TABLE public.jurnal
  ADD COLUMN IF NOT EXISTS siklus VARCHAR(20) NULL;

-- Semua jurnal lama dibuat lewat API siklus-pengeluaran (TRANSAKSI_UTANG dan
-- jurnal pengujiannya), sehingga dipetakan ke siklus pengeluaran.
UPDATE public.jurnal
SET siklus = 'pengeluaran'
WHERE siklus IS NULL;

ALTER TABLE public.jurnal
  ALTER COLUMN siklus SET NOT NULL;

ALTER TABLE public.jurnal
  DROP CONSTRAINT IF EXISTS chk_jurnal_siklus;

ALTER TABLE public.jurnal
  ADD CONSTRAINT chk_jurnal_siklus
  CHECK (siklus IN ('pendapatan', 'pengeluaran', 'produksi', 'penggajian'));

CREATE INDEX IF NOT EXISTS idx_jurnal_siklus_tanggal
  ON public.jurnal (siklus, tanggal_jurnal);

-- Jurnal umum manual tidak selalu punya dokumen sumber.
ALTER TABLE public.jurnal
  ALTER COLUMN sumber_id DROP NOT NULL;

-- Satu baris detail jurnal hanya boleh masuk buku besar satu kali.
CREATE UNIQUE INDEX IF NOT EXISTS uq_buku_besar_jurnal_detail
  ON public.buku_besar (jurnal_detail_id);

-- Membuat jurnal Draft beserta seluruh barisnya dalam satu transaksi.
CREATE OR REPLACE FUNCTION public.create_jurnal_atomic(
  p_siklus TEXT,
  p_tanggal_jurnal DATE,
  p_deskripsi TEXT,
  p_jenis_sumber TEXT,
  p_sumber_id BIGINT,
  p_dibuat_oleh BIGINT,
  p_details JSONB
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jurnal_id BIGINT;
  v_line JSONB;
  v_akun_id BIGINT;
  v_debit NUMERIC(18, 2);
  v_kredit NUMERIC(18, 2);
  v_total_debit NUMERIC(18, 2) := 0;
  v_total_kredit NUMERIC(18, 2) := 0;
  v_index INT := 0;
BEGIN
  IF p_siklus IS NULL OR p_siklus NOT IN ('pendapatan', 'pengeluaran', 'produksi', 'penggajian') THEN
    RAISE EXCEPTION 'Siklus jurnal tidak valid: %', p_siklus;
  END IF;
  IF p_tanggal_jurnal IS NULL THEN
    RAISE EXCEPTION 'Tanggal jurnal wajib diisi';
  END IF;
  IF NULLIF(BTRIM(p_deskripsi), '') IS NULL THEN
    RAISE EXCEPTION 'Deskripsi jurnal wajib diisi';
  END IF;
  IF p_dibuat_oleh IS NULL THEN
    RAISE EXCEPTION 'Pembuat jurnal wajib diisi';
  END IF;
  IF p_details IS NULL
     OR jsonb_typeof(p_details) <> 'array'
     OR jsonb_array_length(p_details) < 2 THEN
    RAISE EXCEPTION 'Jurnal minimal memiliki dua baris (debit dan kredit)';
  END IF;

  FOR v_line IN SELECT value FROM jsonb_array_elements(p_details)
  LOOP
    v_index := v_index + 1;
    v_akun_id := (v_line->>'akun_id')::BIGINT;
    v_debit := COALESCE((v_line->>'debit')::NUMERIC, 0);
    v_kredit := COALESCE((v_line->>'kredit')::NUMERIC, 0);

    IF v_akun_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.akun WHERE akun_id = v_akun_id
    ) THEN
      RAISE EXCEPTION 'Akun pada baris % tidak ditemukan', v_index;
    END IF;
    IF v_debit < 0 OR v_kredit < 0 THEN
      RAISE EXCEPTION 'Nilai debit/kredit pada baris % tidak boleh negatif', v_index;
    END IF;
    IF (v_debit > 0) = (v_kredit > 0) THEN
      RAISE EXCEPTION 'Baris % harus berisi debit atau kredit saja (tidak boleh keduanya / kosong)', v_index;
    END IF;

    v_total_debit := v_total_debit + v_debit;
    v_total_kredit := v_total_kredit + v_kredit;
  END LOOP;

  IF v_total_debit <> v_total_kredit THEN
    RAISE EXCEPTION 'Jurnal tidak seimbang: total debit % tidak sama dengan total kredit %',
      v_total_debit, v_total_kredit;
  END IF;

  INSERT INTO public.jurnal (
    no_jurnal,
    tanggal_jurnal,
    deskripsi,
    jenis_sumber,
    sumber_id,
    status,
    dibuat_oleh,
    diposting_oleh,
    tanggal_posting,
    siklus
  )
  VALUES (
    'JRN-' || to_char(p_tanggal_jurnal, 'YYYYMMDD') || '-' ||
      upper(substr(md5(random()::TEXT || clock_timestamp()::TEXT), 1, 8)),
    p_tanggal_jurnal,
    BTRIM(p_deskripsi),
    COALESCE(NULLIF(BTRIM(p_jenis_sumber), ''), 'JURNAL_UMUM'),
    p_sumber_id,
    'Draft',
    p_dibuat_oleh,
    NULL,
    NULL,
    p_siklus
  )
  RETURNING jurnal_id INTO v_jurnal_id;

  INSERT INTO public.jurnal_detail (jurnal_id, akun_id, debit, kredit)
  SELECT
    v_jurnal_id,
    (e.value->>'akun_id')::BIGINT,
    COALESCE((e.value->>'debit')::NUMERIC, 0),
    COALESCE((e.value->>'kredit')::NUMERIC, 0)
  FROM jsonb_array_elements(p_details) WITH ORDINALITY AS e(value, urutan)
  ORDER BY e.urutan;

  RETURN v_jurnal_id;
END;
$$;

-- Memposting jurnal ke buku besar secara atomik. Jika salah satu langkah gagal,
-- seluruh perubahan dibatalkan sehingga jurnal tetap Draft dan buku besar bersih.
CREATE OR REPLACE FUNCTION public.post_jurnal_atomic(
  p_jurnal_id BIGINT,
  p_siklus TEXT,
  p_actor_id BIGINT
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jurnal RECORD;
  v_count INT := 0;
  v_invalid INT := 0;
  v_total_debit NUMERIC(18, 2) := 0;
  v_total_kredit NUMERIC(18, 2) := 0;
  v_periode TEXT;
BEGIN
  SELECT jurnal_id, siklus, status, tanggal_jurnal
  INTO v_jurnal
  FROM public.jurnal
  WHERE jurnal_id = p_jurnal_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jurnal tidak ditemukan';
  END IF;
  IF v_jurnal.siklus <> p_siklus THEN
    RAISE EXCEPTION 'Jurnal bukan milik siklus %', p_siklus;
  END IF;
  IF v_jurnal.status <> 'Draft' THEN
    RAISE EXCEPTION 'Hanya jurnal Draft yang dapat diposting (status saat ini: %)', v_jurnal.status;
  END IF;
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'Pemosting jurnal wajib diisi';
  END IF;

  SELECT
    COUNT(*),
    COUNT(*) FILTER (
      WHERE COALESCE(debit, 0) < 0
         OR COALESCE(kredit, 0) < 0
         OR (COALESCE(debit, 0) > 0) = (COALESCE(kredit, 0) > 0)
    ),
    COALESCE(SUM(COALESCE(debit, 0)), 0),
    COALESCE(SUM(COALESCE(kredit, 0)), 0)
  INTO v_count, v_invalid, v_total_debit, v_total_kredit
  FROM public.jurnal_detail
  WHERE jurnal_id = p_jurnal_id;

  IF v_count < 2 THEN
    RAISE EXCEPTION 'Jurnal harus memiliki minimal dua baris';
  END IF;
  IF v_invalid > 0 THEN
    RAISE EXCEPTION 'Terdapat baris jurnal yang tidak valid (debit dan kredit harus salah satu)';
  END IF;
  IF v_total_debit <> v_total_kredit THEN
    RAISE EXCEPTION 'Jurnal tidak seimbang dan tidak dapat diposting';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.buku_besar bb
    JOIN public.jurnal_detail jd ON jd.jurnal_detail_id = bb.jurnal_detail_id
    WHERE jd.jurnal_id = p_jurnal_id
  ) THEN
    RAISE EXCEPTION 'Jurnal ini sudah pernah masuk buku besar (posting ganda ditolak)';
  END IF;

  v_periode := to_char(
    COALESCE(v_jurnal.tanggal_jurnal, (NOW() AT TIME ZONE 'Asia/Jakarta')::DATE),
    'YYYY-MM'
  );

  INSERT INTO public.buku_besar (akun_id, jurnal_detail_id, periode, debit, kredit, saldo)
  SELECT
    akun_id,
    jurnal_detail_id,
    v_periode,
    COALESCE(debit, 0),
    COALESCE(kredit, 0),
    COALESCE(debit, 0) - COALESCE(kredit, 0)
  FROM public.jurnal_detail
  WHERE jurnal_id = p_jurnal_id
  ORDER BY jurnal_detail_id;

  UPDATE public.jurnal
  SET
    status = 'Diposting',
    diposting_oleh = p_actor_id,
    tanggal_posting = (NOW() AT TIME ZONE 'Asia/Jakarta')::DATE
  WHERE jurnal_id = p_jurnal_id;

  RETURN p_jurnal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_jurnal_atomic(TEXT, DATE, TEXT, TEXT, BIGINT, BIGINT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_jurnal_atomic(TEXT, DATE, TEXT, TEXT, BIGINT, BIGINT, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.post_jurnal_atomic(BIGINT, TEXT, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_jurnal_atomic(BIGINT, TEXT, BIGINT) TO service_role;

-- =====================================================================
-- B. PEMBAYARAN / SETORAN PPN KELUARAN
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.pembayaran_ppn (
  id_pembayaran_pajak BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  bulan_periode INT NOT NULL CHECK (bulan_periode BETWEEN 1 AND 12),
  tahun_periode INT NOT NULL CHECK (tahun_periode BETWEEN 2000 AND 2100),
  total_pajak_terutang NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (total_pajak_terutang >= 0),
  nominal_pembayaran NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (nominal_pembayaran >= 0),
  tanggal_pembayaran DATE NULL,
  nomor_referensi VARCHAR(100) NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'BELUM_DIBAYAR'
    CHECK (status IN ('BELUM_DIBAYAR', 'SUDAH_DIBAYAR')),
  catatan TEXT NULL,
  created_by BIGINT NULL,
  disetujui_oleh BIGINT NULL,
  disetujui_pada TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_pembayaran_ppn_belum_nol
    CHECK (status <> 'BELUM_DIBAYAR' OR nominal_pembayaran = 0),
  CONSTRAINT chk_pembayaran_ppn_lunas_positif
    CHECK (
      status <> 'SUDAH_DIBAYAR'
      OR (nominal_pembayaran > 0 AND tanggal_pembayaran IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS idx_pembayaran_ppn_periode
  ON public.pembayaran_ppn (tahun_periode, bulan_periode);

CREATE INDEX IF NOT EXISTS idx_pembayaran_ppn_status
  ON public.pembayaran_ppn (status);

CREATE UNIQUE INDEX IF NOT EXISTS uq_pembayaran_ppn_nomor_referensi
  ON public.pembayaran_ppn (LOWER(BTRIM(nomor_referensi)))
  WHERE nomor_referensi IS NOT NULL AND BTRIM(nomor_referensi) <> '';

ALTER TABLE public.pembayaran_ppn ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.pembayaran_ppn FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.pembayaran_ppn TO service_role;

-- PPN Keluaran neto satu masa pajak = PPN invoice aktif + koreksi retur (nilai negatif).
-- Aturan ini sama dengan getLaporanPPNKeluaran di ppn.service.ts.
CREATE OR REPLACE FUNCTION public.hitung_ppn_keluaran_neto(
  p_tahun_periode INT,
  p_bulan_periode INT
)
RETURNS NUMERIC
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT GREATEST(
    0,
    COALESCE((
      SELECT SUM(i.ppn)
      FROM public.invoices i
      WHERE i.invoice_status NOT IN ('DRAFT', 'CANCELLED')
        AND i.invoice_date >= make_date(p_tahun_periode, p_bulan_periode, 1)
        AND i.invoice_date < (make_date(p_tahun_periode, p_bulan_periode, 1) + INTERVAL '1 month')
    ), 0)
    +
    COALESCE((
      SELECT SUM(pp.jumlah_pajak)
      FROM public.perhitungan_pajak pp
      WHERE pp.id_jenis_pajak = 1
        AND pp.status_perhitungan = 'Adjustment'
        AND pp.tanggal_perhitungan >= make_date(p_tahun_periode, p_bulan_periode, 1)
        AND pp.tanggal_perhitungan < (make_date(p_tahun_periode, p_bulan_periode, 1) + INTERVAL '1 month')
    ), 0)
  );
$$;

CREATE OR REPLACE FUNCTION public.create_pembayaran_ppn_atomic(
  p_bulan_periode INT,
  p_tahun_periode INT,
  p_nominal_pembayaran NUMERIC,
  p_tanggal_pembayaran DATE DEFAULT NULL,
  p_nomor_referensi TEXT DEFAULT NULL,
  p_status TEXT DEFAULT 'BELUM_DIBAYAR',
  p_catatan TEXT DEFAULT NULL,
  p_created_by BIGINT DEFAULT NULL,
  p_disetujui_oleh BIGINT DEFAULT NULL
)
RETURNS public.pembayaran_ppn
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_terutang NUMERIC(18, 2) := 0;
  v_sudah_disetor NUMERIC(18, 2) := 0;
  v_sisa NUMERIC(18, 2) := 0;
  v_ref TEXT := NULLIF(BTRIM(p_nomor_referensi), '');
  v_inserted public.pembayaran_ppn;
BEGIN
  IF p_bulan_periode < 1 OR p_bulan_periode > 12 THEN
    RAISE EXCEPTION 'Bulan periode tidak valid: %', p_bulan_periode;
  END IF;
  IF p_tahun_periode < 2000 OR p_tahun_periode > 2100 THEN
    RAISE EXCEPTION 'Tahun periode tidak valid: %', p_tahun_periode;
  END IF;
  IF p_status NOT IN ('BELUM_DIBAYAR', 'SUDAH_DIBAYAR') THEN
    RAISE EXCEPTION 'Status pembayaran PPN tidak valid: %', p_status;
  END IF;

  -- Kunci per masa pajak PPN (namespace berbeda dari PPh 21)
  PERFORM pg_advisory_xact_lock(hashtext('pembayaran_ppn'), p_tahun_periode * 100 + p_bulan_periode);

  v_total_terutang := public.hitung_ppn_keluaran_neto(p_tahun_periode, p_bulan_periode);

  SELECT COALESCE(SUM(nominal_pembayaran), 0)
  INTO v_sudah_disetor
  FROM public.pembayaran_ppn
  WHERE tahun_periode = p_tahun_periode
    AND bulan_periode = p_bulan_periode
    AND status = 'SUDAH_DIBAYAR';

  v_sisa := GREATEST(0, v_total_terutang - v_sudah_disetor);

  IF v_total_terutang <= 0 THEN
    RAISE EXCEPTION 'Tidak ada PPN Keluaran terutang pada periode %/%', p_bulan_periode, p_tahun_periode;
  END IF;

  IF p_status = 'SUDAH_DIBAYAR' THEN
    IF p_nominal_pembayaran IS NULL OR p_nominal_pembayaran <= 0 THEN
      RAISE EXCEPTION 'Nominal pembayaran harus lebih dari 0 untuk status SUDAH_DIBAYAR';
    END IF;
    IF p_tanggal_pembayaran IS NULL THEN
      RAISE EXCEPTION 'Tanggal pembayaran wajib diisi untuk status SUDAH_DIBAYAR';
    END IF;
    IF p_nominal_pembayaran > v_sisa THEN
      RAISE EXCEPTION 'Nominal pembayaran (Rp%) melebihi sisa PPN yang belum disetor (Rp%)', p_nominal_pembayaran, v_sisa;
    END IF;
  ELSIF v_sisa <= 0 THEN
    RAISE EXCEPTION 'PPN Keluaran periode %/% sudah lunas disetor', p_bulan_periode, p_tahun_periode;
  END IF;

  INSERT INTO public.pembayaran_ppn (
    bulan_periode,
    tahun_periode,
    total_pajak_terutang,
    nominal_pembayaran,
    tanggal_pembayaran,
    nomor_referensi,
    status,
    catatan,
    created_by,
    disetujui_oleh,
    disetujui_pada
  )
  VALUES (
    p_bulan_periode,
    p_tahun_periode,
    v_total_terutang,
    CASE WHEN p_status = 'SUDAH_DIBAYAR' THEN p_nominal_pembayaran ELSE 0 END,
    CASE WHEN p_status = 'SUDAH_DIBAYAR' THEN p_tanggal_pembayaran ELSE NULL END,
    v_ref,
    p_status,
    NULLIF(BTRIM(p_catatan), ''),
    p_created_by,
    CASE WHEN p_status = 'SUDAH_DIBAYAR' THEN p_disetujui_oleh ELSE NULL END,
    CASE WHEN p_status = 'SUDAH_DIBAYAR' AND p_disetujui_oleh IS NOT NULL THEN NOW() ELSE NULL END
  )
  RETURNING * INTO v_inserted;

  RETURN v_inserted;
END;
$$;

CREATE OR REPLACE FUNCTION public.lunasi_pembayaran_ppn_atomic(
  p_id_pembayaran_pajak BIGINT,
  p_nominal_pembayaran NUMERIC,
  p_tanggal_pembayaran DATE,
  p_nomor_referensi TEXT DEFAULT NULL,
  p_catatan TEXT DEFAULT NULL,
  p_disetujui_oleh BIGINT DEFAULT NULL
)
RETURNS public.pembayaran_ppn
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.pembayaran_ppn;
  v_total_terutang NUMERIC(18, 2) := 0;
  v_sudah_disetor NUMERIC(18, 2) := 0;
  v_sisa NUMERIC(18, 2) := 0;
  v_ref TEXT := NULLIF(BTRIM(p_nomor_referensi), '');
  v_updated public.pembayaran_ppn;
BEGIN
  SELECT *
  INTO v_existing
  FROM public.pembayaran_ppn
  WHERE id_pembayaran_pajak = p_id_pembayaran_pajak
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data pembayaran PPN tidak ditemukan';
  END IF;
  IF v_existing.status = 'SUDAH_DIBAYAR' THEN
    RAISE EXCEPTION 'Pembayaran PPN ini sudah berstatus SUDAH_DIBAYAR';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext('pembayaran_ppn'),
    v_existing.tahun_periode * 100 + v_existing.bulan_periode
  );

  v_total_terutang := public.hitung_ppn_keluaran_neto(v_existing.tahun_periode, v_existing.bulan_periode);

  SELECT COALESCE(SUM(nominal_pembayaran), 0)
  INTO v_sudah_disetor
  FROM public.pembayaran_ppn
  WHERE tahun_periode = v_existing.tahun_periode
    AND bulan_periode = v_existing.bulan_periode
    AND status = 'SUDAH_DIBAYAR';

  v_sisa := GREATEST(0, v_total_terutang - v_sudah_disetor);

  IF v_total_terutang <= 0 THEN
    RAISE EXCEPTION 'Tidak ada PPN Keluaran terutang pada periode %/%', v_existing.bulan_periode, v_existing.tahun_periode;
  END IF;
  IF p_nominal_pembayaran IS NULL OR p_nominal_pembayaran <= 0 THEN
    RAISE EXCEPTION 'Nominal pembayaran harus lebih dari 0';
  END IF;
  IF p_tanggal_pembayaran IS NULL THEN
    RAISE EXCEPTION 'Tanggal pembayaran wajib diisi';
  END IF;
  IF p_nominal_pembayaran > v_sisa THEN
    RAISE EXCEPTION 'Nominal pembayaran (Rp%) melebihi sisa PPN yang belum disetor (Rp%)', p_nominal_pembayaran, v_sisa;
  END IF;

  UPDATE public.pembayaran_ppn
  SET
    total_pajak_terutang = v_total_terutang,
    nominal_pembayaran = p_nominal_pembayaran,
    tanggal_pembayaran = p_tanggal_pembayaran,
    nomor_referensi = COALESCE(v_ref, v_existing.nomor_referensi),
    status = 'SUDAH_DIBAYAR',
    catatan = COALESCE(NULLIF(BTRIM(p_catatan), ''), v_existing.catatan),
    disetujui_oleh = p_disetujui_oleh,
    disetujui_pada = NOW(),
    updated_at = NOW()
  WHERE id_pembayaran_pajak = p_id_pembayaran_pajak
  RETURNING * INTO v_updated;

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.hitung_ppn_keluaran_neto(INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hitung_ppn_keluaran_neto(INT, INT) TO service_role;

REVOKE ALL ON FUNCTION public.create_pembayaran_ppn_atomic(INT, INT, NUMERIC, DATE, TEXT, TEXT, TEXT, BIGINT, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_pembayaran_ppn_atomic(INT, INT, NUMERIC, DATE, TEXT, TEXT, TEXT, BIGINT, BIGINT) TO service_role;

REVOKE ALL ON FUNCTION public.lunasi_pembayaran_ppn_atomic(BIGINT, NUMERIC, DATE, TEXT, TEXT, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lunasi_pembayaran_ppn_atomic(BIGINT, NUMERIC, DATE, TEXT, TEXT, BIGINT) TO service_role;

-- =====================================================================
-- C. JEJAK ACC PADA PEMBAYARAN PPh 21
-- =====================================================================

ALTER TABLE public.pembayaran_pph21
  ADD COLUMN IF NOT EXISTS disetujui_oleh BIGINT NULL,
  ADD COLUMN IF NOT EXISTS disetujui_pada TIMESTAMPTZ NULL;

-- Versi lama (tanpa p_disetujui_oleh) dihapus agar tidak ada overload ganda.
DROP FUNCTION IF EXISTS public.create_pembayaran_pph21_atomic(INT, INT, NUMERIC, DATE, TEXT, TEXT, TEXT, BIGINT);
DROP FUNCTION IF EXISTS public.lunasi_pembayaran_pph21_atomic(BIGINT, NUMERIC, DATE, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.create_pembayaran_pph21_atomic(
  p_bulan_periode INT,
  p_tahun_periode INT,
  p_nominal_pembayaran NUMERIC,
  p_tanggal_pembayaran DATE DEFAULT NULL,
  p_nomor_referensi TEXT DEFAULT NULL,
  p_status TEXT DEFAULT 'BELUM_DIBAYAR',
  p_catatan TEXT DEFAULT NULL,
  p_created_by BIGINT DEFAULT NULL,
  p_disetujui_oleh BIGINT DEFAULT NULL
)
RETURNS public.pembayaran_pph21
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_terutang NUMERIC(15, 2) := 0;
  v_sudah_disetor NUMERIC(15, 2) := 0;
  v_sisa NUMERIC(15, 2) := 0;
  v_ref TEXT := NULLIF(BTRIM(p_nomor_referensi), '');
  v_inserted public.pembayaran_pph21;
BEGIN
  IF p_bulan_periode < 1 OR p_bulan_periode > 12 THEN
    RAISE EXCEPTION 'Bulan periode tidak valid: %', p_bulan_periode;
  END IF;
  IF p_tahun_periode < 2000 OR p_tahun_periode > 2100 THEN
    RAISE EXCEPTION 'Tahun periode tidak valid: %', p_tahun_periode;
  END IF;
  IF p_status NOT IN ('BELUM_DIBAYAR', 'SUDAH_DIBAYAR') THEN
    RAISE EXCEPTION 'Status pembayaran PPh 21 tidak valid: %', p_status;
  END IF;

  PERFORM pg_advisory_xact_lock(p_tahun_periode, p_bulan_periode);

  SELECT COALESCE(SUM(pt.jumlah), 0)
  INTO v_total_terutang
  FROM public.penggajian pg
  JOIN public.potongan pt ON pt.id_penggajian = pg.id_penggajian
  WHERE pg.tahun_periode = p_tahun_periode
    AND pg.bulan_periode = p_bulan_periode
    AND LOWER(REGEXP_REPLACE(BTRIM(pt.jenis), '\s+', ' ', 'g')) IN ('pph pasal 21', 'pph 21', 'pph21');

  SELECT COALESCE(SUM(nominal_pembayaran), 0)
  INTO v_sudah_disetor
  FROM public.pembayaran_pph21
  WHERE tahun_periode = p_tahun_periode
    AND bulan_periode = p_bulan_periode
    AND status = 'SUDAH_DIBAYAR';

  v_sisa := GREATEST(0, v_total_terutang - v_sudah_disetor);

  IF p_status = 'SUDAH_DIBAYAR' THEN
    IF v_total_terutang <= 0 THEN
      RAISE EXCEPTION 'Tidak ada kewajiban PPh 21 terutang pada periode %/%', p_bulan_periode, p_tahun_periode;
    END IF;
    IF p_nominal_pembayaran IS NULL OR p_nominal_pembayaran <= 0 THEN
      RAISE EXCEPTION 'Nominal pembayaran harus lebih dari 0 untuk status SUDAH_DIBAYAR';
    END IF;
    IF p_tanggal_pembayaran IS NULL THEN
      RAISE EXCEPTION 'Tanggal pembayaran wajib diisi untuk status SUDAH_DIBAYAR';
    END IF;
    IF p_nominal_pembayaran > v_sisa THEN
      RAISE EXCEPTION 'Nominal pembayaran (Rp%) melebihi sisa PPh 21 yang belum disetor (Rp%)', p_nominal_pembayaran, v_sisa;
    END IF;
  END IF;

  INSERT INTO public.pembayaran_pph21 (
    bulan_periode,
    tahun_periode,
    total_pajak_terutang,
    nominal_pembayaran,
    tanggal_pembayaran,
    nomor_referensi,
    status,
    catatan,
    created_by,
    disetujui_oleh,
    disetujui_pada
  )
  VALUES (
    p_bulan_periode,
    p_tahun_periode,
    v_total_terutang,
    CASE WHEN p_status = 'SUDAH_DIBAYAR' THEN p_nominal_pembayaran ELSE 0 END,
    p_tanggal_pembayaran,
    v_ref,
    p_status,
    NULLIF(BTRIM(p_catatan), ''),
    p_created_by,
    CASE WHEN p_status = 'SUDAH_DIBAYAR' THEN p_disetujui_oleh ELSE NULL END,
    CASE WHEN p_status = 'SUDAH_DIBAYAR' AND p_disetujui_oleh IS NOT NULL THEN NOW() ELSE NULL END
  )
  RETURNING * INTO v_inserted;

  RETURN v_inserted;
END;
$$;

CREATE OR REPLACE FUNCTION public.lunasi_pembayaran_pph21_atomic(
  p_id_pembayaran_pajak BIGINT,
  p_nominal_pembayaran NUMERIC,
  p_tanggal_pembayaran DATE,
  p_nomor_referensi TEXT DEFAULT NULL,
  p_catatan TEXT DEFAULT NULL,
  p_disetujui_oleh BIGINT DEFAULT NULL
)
RETURNS public.pembayaran_pph21
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.pembayaran_pph21;
  v_total_terutang NUMERIC(15, 2) := 0;
  v_sudah_disetor NUMERIC(15, 2) := 0;
  v_sisa NUMERIC(15, 2) := 0;
  v_ref TEXT := NULLIF(BTRIM(p_nomor_referensi), '');
  v_updated public.pembayaran_pph21;
BEGIN
  SELECT *
  INTO v_existing
  FROM public.pembayaran_pph21
  WHERE id_pembayaran_pajak = p_id_pembayaran_pajak
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data pembayaran PPh 21 tidak ditemukan';
  END IF;

  IF v_existing.status = 'SUDAH_DIBAYAR' THEN
    RAISE EXCEPTION 'Pembayaran PPh 21 ini sudah berstatus SUDAH_DIBAYAR';
  END IF;

  PERFORM pg_advisory_xact_lock(v_existing.tahun_periode, v_existing.bulan_periode);

  SELECT COALESCE(SUM(pt.jumlah), 0)
  INTO v_total_terutang
  FROM public.penggajian pg
  JOIN public.potongan pt ON pt.id_penggajian = pg.id_penggajian
  WHERE pg.tahun_periode = v_existing.tahun_periode
    AND pg.bulan_periode = v_existing.bulan_periode
    AND LOWER(REGEXP_REPLACE(BTRIM(pt.jenis), '\s+', ' ', 'g')) IN ('pph pasal 21', 'pph 21', 'pph21');

  SELECT COALESCE(SUM(nominal_pembayaran), 0)
  INTO v_sudah_disetor
  FROM public.pembayaran_pph21
  WHERE tahun_periode = v_existing.tahun_periode
    AND bulan_periode = v_existing.bulan_periode
    AND status = 'SUDAH_DIBAYAR';

  v_sisa := GREATEST(0, v_total_terutang - v_sudah_disetor);

  IF v_total_terutang <= 0 THEN
    RAISE EXCEPTION 'Tidak ada kewajiban PPh 21 terutang pada periode %/%', v_existing.bulan_periode, v_existing.tahun_periode;
  END IF;
  IF p_nominal_pembayaran IS NULL OR p_nominal_pembayaran <= 0 THEN
    RAISE EXCEPTION 'Nominal pembayaran harus lebih dari 0';
  END IF;
  IF p_tanggal_pembayaran IS NULL THEN
    RAISE EXCEPTION 'Tanggal pembayaran wajib diisi';
  END IF;
  IF p_nominal_pembayaran > v_sisa THEN
    RAISE EXCEPTION 'Nominal pembayaran (Rp%) melebihi sisa PPh 21 yang belum disetor (Rp%)', p_nominal_pembayaran, v_sisa;
  END IF;

  UPDATE public.pembayaran_pph21
  SET
    total_pajak_terutang = v_total_terutang,
    nominal_pembayaran = p_nominal_pembayaran,
    tanggal_pembayaran = p_tanggal_pembayaran,
    nomor_referensi = COALESCE(v_ref, v_existing.nomor_referensi),
    status = 'SUDAH_DIBAYAR',
    catatan = COALESCE(NULLIF(BTRIM(p_catatan), ''), v_existing.catatan),
    disetujui_oleh = p_disetujui_oleh,
    disetujui_pada = NOW(),
    updated_at = NOW()
  WHERE id_pembayaran_pajak = p_id_pembayaran_pajak
  RETURNING * INTO v_updated;

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.create_pembayaran_pph21_atomic(INT, INT, NUMERIC, DATE, TEXT, TEXT, TEXT, BIGINT, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_pembayaran_pph21_atomic(INT, INT, NUMERIC, DATE, TEXT, TEXT, TEXT, BIGINT, BIGINT) TO service_role;

REVOKE ALL ON FUNCTION public.lunasi_pembayaran_pph21_atomic(BIGINT, NUMERIC, DATE, TEXT, TEXT, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lunasi_pembayaran_pph21_atomic(BIGINT, NUMERIC, DATE, TEXT, TEXT, BIGINT) TO service_role;

COMMIT;
