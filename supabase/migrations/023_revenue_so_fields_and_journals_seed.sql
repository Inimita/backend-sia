-- 023: Penambahan kolom gudang & metode pembayaran pada sales_orders,
--      serta seed akun COA & 2 contoh Jurnal Pendapatan (Accrual Basis Perpetual:
--      1 Penjualan Kredit dan 1 Penjualan Tunai) untuk integrasi halaman Laporan.
--
-- Migration ini bersifat idempoten dan aman dijalankan ulang.

BEGIN;

-- 1. Kolom gudang & metode pembayaran pada public.sales_orders
ALTER TABLE public.sales_orders
  ADD COLUMN IF NOT EXISTS warehouse_name TEXT,
  ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'KREDIT';

ALTER TABLE public.sales_orders
  DROP CONSTRAINT IF EXISTS chk_sales_orders_payment_method;

ALTER TABLE public.sales_orders
  ADD CONSTRAINT chk_sales_orders_payment_method
  CHECK (payment_method IN ('TUNAI', 'KREDIT'));

-- 2. Pastikan akun COA standar Siklus Pendapatan tersedia & seed 2 contoh jurnal
DO $$
DECLARE
  v_grup_id BIGINT;
  v_actor_id BIGINT;
  v_akun_kas BIGINT;
  v_akun_piutang BIGINT;
  v_akun_persediaan BIGINT;
  v_akun_pendapatan BIGINT;
  v_akun_hpp BIGINT;
  v_jurnal_id BIGINT;
BEGIN
  IF to_regclass('public.akun') IS NULL OR to_regclass('public.jurnal') IS NULL THEN
    RETURN;
  END IF;

  SELECT grup_akun_id INTO v_grup_id
  FROM public.grup_akun
  ORDER BY grup_akun_id ASC
  LIMIT 1;

  IF v_grup_id IS NULL THEN
    INSERT INTO public.grup_akun (grup_akun_kode, grup_akun_nama)
    VALUES ('GRP-REV', 'Akun Siklus Pendapatan')
    RETURNING grup_akun_id INTO v_grup_id;
  END IF;

  SELECT id_user INTO v_actor_id
  FROM public.users
  WHERE is_active = TRUE
  ORDER BY id_user ASC
  LIMIT 1;

  IF v_actor_id IS NULL THEN
    SELECT id_user INTO v_actor_id FROM public.users ORDER BY id_user ASC LIMIT 1;
  END IF;

  IF v_actor_id IS NULL THEN
    RETURN;
  END IF;

  -- Kas dan Bank (1101)
  SELECT akun_id INTO v_akun_kas FROM public.akun WHERE akun_kode = '1101' LIMIT 1;
  IF v_akun_kas IS NULL THEN
    INSERT INTO public.akun (akun_kode, akun_nama, grup_akun_id, saldo_normal)
    VALUES ('1101', 'Kas dan Bank', v_grup_id, 'Debit')
    RETURNING akun_id INTO v_akun_kas;
  END IF;

  -- Piutang Usaha (1102)
  SELECT akun_id INTO v_akun_piutang FROM public.akun WHERE akun_kode = '1102' LIMIT 1;
  IF v_akun_piutang IS NULL THEN
    INSERT INTO public.akun (akun_kode, akun_nama, grup_akun_id, saldo_normal)
    VALUES ('1102', 'Piutang Usaha', v_grup_id, 'Debit')
    RETURNING akun_id INTO v_akun_piutang;
  END IF;

  -- Persediaan Barang Jadi (1105)
  SELECT akun_id INTO v_akun_persediaan FROM public.akun WHERE akun_kode = '1105' LIMIT 1;
  IF v_akun_persediaan IS NULL THEN
    INSERT INTO public.akun (akun_kode, akun_nama, grup_akun_id, saldo_normal)
    VALUES ('1105', 'Persediaan Barang Jadi', v_grup_id, 'Debit')
    RETURNING akun_id INTO v_akun_persediaan;
  END IF;

  -- Pendapatan Penjualan (4101)
  SELECT akun_id INTO v_akun_pendapatan FROM public.akun WHERE akun_kode = '4101' LIMIT 1;
  IF v_akun_pendapatan IS NULL THEN
    INSERT INTO public.akun (akun_kode, akun_nama, grup_akun_id, saldo_normal)
    VALUES ('4101', 'Pendapatan Penjualan', v_grup_id, 'Kredit')
    RETURNING akun_id INTO v_akun_pendapatan;
  END IF;

  -- Beban Pokok Penjualan / HPP (5101)
  SELECT akun_id INTO v_akun_hpp FROM public.akun WHERE akun_kode = '5101' LIMIT 1;
  IF v_akun_hpp IS NULL THEN
    INSERT INTO public.akun (akun_kode, akun_nama, grup_akun_id, saldo_normal)
    VALUES ('5101', 'Beban Pokok Penjualan (HPP)', v_grup_id, 'Debit')
    RETURNING akun_id INTO v_akun_hpp;
  END IF;

  -- Seed Contoh 1: Jurnal Penjualan Kredit (100 karton Ultra Milk Full Cream 1L @ Rp144.000, HPP Rp54.000)
  IF NOT EXISTS (
    SELECT 1 FROM public.jurnal
    WHERE siklus = 'pendapatan' AND jenis_sumber = 'PENJUALAN_KREDIT'
  ) THEN
    SELECT public.create_jurnal_atomic(
      'pendapatan',
      CURRENT_DATE,
      'Penjualan Kredit INV-SEED-001 — 100 karton Ultra Milk Full Cream 1L @ Rp144.000 (Accrual Basis & HPP)',
      'PENJUALAN_KREDIT',
      NULL,
      v_actor_id,
      jsonb_build_array(
        jsonb_build_object('akun_id', v_akun_piutang, 'debit', 14400000.00, 'kredit', 0),
        jsonb_build_object('akun_id', v_akun_pendapatan, 'debit', 0, 'kredit', 14400000.00),
        jsonb_build_object('akun_id', v_akun_hpp, 'debit', 5400000.00, 'kredit', 0),
        jsonb_build_object('akun_id', v_akun_persediaan, 'debit', 0, 'kredit', 5400000.00)
      )
    ) INTO v_jurnal_id;

    PERFORM public.post_jurnal_atomic(v_jurnal_id, 'pendapatan', v_actor_id);
  END IF;

  -- Seed Contoh 2: Jurnal Penjualan Tunai (50 karton Ultra Milk Cokelat 250ml @ Rp96.000, HPP Rp48.500)
  IF NOT EXISTS (
    SELECT 1 FROM public.jurnal
    WHERE siklus = 'pendapatan' AND jenis_sumber = 'PENJUALAN_TUNAI'
  ) THEN
    SELECT public.create_jurnal_atomic(
      'pendapatan',
      CURRENT_DATE,
      'Penjualan Tunai SO-TUNAI-001 — 50 karton Ultra Milk Cokelat 250ml @ Rp96.000 (Accrual Basis & HPP)',
      'PENJUALAN_TUNAI',
      NULL,
      v_actor_id,
      jsonb_build_array(
        jsonb_build_object('akun_id', v_akun_kas, 'debit', 4800000.00, 'kredit', 0),
        jsonb_build_object('akun_id', v_akun_pendapatan, 'debit', 0, 'kredit', 4800000.00),
        jsonb_build_object('akun_id', v_akun_hpp, 'debit', 2425000.00, 'kredit', 0),
        jsonb_build_object('akun_id', v_akun_persediaan, 'debit', 0, 'kredit', 2425000.00)
      )
    ) INTO v_jurnal_id;

    PERFORM public.post_jurnal_atomic(v_jurnal_id, 'pendapatan', v_actor_id);
  END IF;
END;
$$;

COMMIT;
