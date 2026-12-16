-- Migration 011: Atomic PostgreSQL RPC untuk pencatatan pembayaran utang
-- Aman & non-destruktif: hanya menambahkan function tanpa mengubah tabel atau data lama.

CREATE OR REPLACE FUNCTION public.create_pembayaran_atomic(
  p_no_pembayaran TEXT,
  p_tanggal_pembayaran DATE,
  p_rekening_bank TEXT,
  p_referensi_pembayaran TEXT,
  p_dibayar_oleh INTEGER,
  p_berkas_bukti TEXT,
  p_allocations JSONB
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pembayaran_id INTEGER;
  v_total_pembayaran NUMERIC(18, 2) := 0;
  v_item JSONB;
  v_utang_id INTEGER;
  v_jumlah_alokasi NUMERIC(18, 2);
  v_sisa_lama NUMERIC(18, 2);
  v_sisa_baru NUMERIC(18, 2);
  v_status_lama TEXT;
  v_status_baru TEXT;
  v_seen_ids INTEGER[] := ARRAY[]::INTEGER[];
BEGIN
  IF p_allocations IS NULL OR jsonb_typeof(p_allocations) <> 'array' OR jsonb_array_length(p_allocations) = 0 THEN
    RAISE EXCEPTION 'Minimal satu utang harus dialokasikan';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_allocations)
  LOOP
    v_utang_id := (v_item ->> 'utang_id')::INTEGER;
    v_jumlah_alokasi := (v_item ->> 'jumlah_alokasi')::NUMERIC(18, 2);

    IF v_utang_id IS NULL OR v_utang_id <= 0 THEN
      RAISE EXCEPTION 'ID transaksi utang tidak valid';
    END IF;

    IF v_utang_id = ANY(v_seen_ids) THEN
      RAISE EXCEPTION 'Satu transaksi utang hanya boleh muncul sekali dalam satu pembayaran';
    END IF;
    v_seen_ids := array_append(v_seen_ids, v_utang_id);

    IF v_jumlah_alokasi IS NULL OR v_jumlah_alokasi <= 0 THEN
      RAISE EXCEPTION 'Alokasi utang % harus lebih besar dari nol', v_utang_id;
    END IF;

    SELECT jumlah_sisa, status_utang
      INTO v_sisa_lama, v_status_lama
      FROM public.transaksi_utang
     WHERE utang_id = v_utang_id
       FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Transaksi utang % tidak ditemukan', v_utang_id;
    END IF;

    IF v_status_lama NOT IN ('Belum Dibayar', 'Dibayar Sebagian') THEN
      RAISE EXCEPTION 'Transaksi utang % tidak dapat menerima pembayaran dengan status %', v_utang_id, v_status_lama;
    END IF;

    IF COALESCE(v_sisa_lama, 0) <= 0 THEN
      RAISE EXCEPTION 'Transaksi utang % tidak memiliki sisa tagihan', v_utang_id;
    END IF;

    IF v_jumlah_alokasi > v_sisa_lama THEN
      RAISE EXCEPTION 'Alokasi pembayaran untuk utang % melebihi sisa tagihan', v_utang_id;
    END IF;

    v_total_pembayaran := v_total_pembayaran + v_jumlah_alokasi;
  END LOOP;

  INSERT INTO public.pembayaran (
    no_pembayaran,
    tanggal_pembayaran,
    jumlah_pembayaran,
    rekening_bank,
    referensi_pembayaran,
    diotorisasi_oleh,
    dibayar_oleh,
    berkas_bukti
  )
  VALUES (
    p_no_pembayaran,
    p_tanggal_pembayaran,
    v_total_pembayaran,
    p_rekening_bank,
    p_referensi_pembayaran,
    NULL,
    p_dibayar_oleh,
    p_berkas_bukti
  )
  RETURNING pembayaran_id INTO v_pembayaran_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_allocations)
  LOOP
    v_utang_id := (v_item ->> 'utang_id')::INTEGER;
    v_jumlah_alokasi := (v_item ->> 'jumlah_alokasi')::NUMERIC(18, 2);

    SELECT jumlah_sisa
      INTO v_sisa_lama
      FROM public.transaksi_utang
     WHERE utang_id = v_utang_id;

    v_sisa_baru := v_sisa_lama - v_jumlah_alokasi;
    v_status_baru := CASE WHEN v_sisa_baru = 0 THEN 'Lunas' ELSE 'Dibayar Sebagian' END;

    INSERT INTO public.alokasi_pembayaran_utang (
      pembayaran_id,
      utang_id,
      jumlah_alokasi
    )
    VALUES (
      v_pembayaran_id,
      v_utang_id,
      v_jumlah_alokasi
    );

    UPDATE public.transaksi_utang
       SET jumlah_sisa = v_sisa_baru,
           status_utang = v_status_baru
     WHERE utang_id = v_utang_id;
  END LOOP;

  RETURN v_pembayaran_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_pembayaran_atomic(TEXT, DATE, TEXT, TEXT, INTEGER, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_pembayaran_atomic(TEXT, DATE, TEXT, TEXT, INTEGER, TEXT, JSONB) TO service_role;
