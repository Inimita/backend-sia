-- 025: perbaikan create_rencana_produksi_checked.
-- detail_bom memakai kolom id_bahan (bukan bahan_id); fungsi lama gagal
-- dengan 'column detail.bahan_id does not exist' sehingga rencana produksi
-- tidak pernah bisa disimpan.

CREATE OR REPLACE FUNCTION public.create_rencana_produksi_checked(
  p_id_bom text,
  p_periode text,
  p_target_produksi numeric,
  p_satuan text
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_material_id public.bahan.bahan_id%TYPE;
  v_material_name public.bahan.nama_bahan%TYPE;
  v_material_unit public.bahan.satuan%TYPE;
  v_available public.bahan.stok_saat_ini%TYPE;
  v_required_per_unit numeric;
  v_required numeric;
  v_shortages jsonb := '[]'::jsonb;
  v_plan public.rencana_produksi%ROWTYPE;
BEGIN
  IF p_target_produksi IS NULL OR p_target_produksi <= 0 THEN
    RAISE EXCEPTION 'Target produksi harus lebih dari nol'
      USING ERRCODE = '22023';
  END IF;

  IF p_satuan IS NULL
    OR p_satuan NOT IN ('pcs', 'karton', 'batang', 'kg', 'liter') THEN
    RAISE EXCEPTION 'Satuan target produksi tidak valid'
      USING ERRCODE = '22023';
  END IF;

  IF p_periode IS NULL OR p_periode !~
    '^(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember) [0-9]{4} - Week [1-4]$' THEN
    RAISE EXCEPTION 'Periode harus menggunakan format Bulan Tahun - Week 1 sampai Week 4'
      USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM public.bom
  WHERE id_bom = p_id_bom
    AND status_bom = 'Aktif'
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BOM tidak ditemukan atau tidak aktif'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.detail_bom
    WHERE id_bom = p_id_bom
  ) THEN
    RAISE EXCEPTION 'BOM belum memiliki detail bahan baku'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.detail_bom
    WHERE id_bom = p_id_bom
      AND (jumlah_kebutuhan IS NULL OR jumlah_kebutuhan < 0)
  ) THEN
    RAISE EXCEPTION 'Kuantitas bahan pada BOM belum valid'
      USING ERRCODE = '22023';
  END IF;

  FOR v_material_id IN
    SELECT detail.id_bahan
    FROM public.detail_bom AS detail
    WHERE detail.id_bom = p_id_bom
    GROUP BY detail.id_bahan
    ORDER BY detail.id_bahan
  LOOP
    SELECT material.nama_bahan, material.satuan, material.stok_saat_ini
    INTO v_material_name, v_material_unit, v_available
    FROM public.bahan AS material
    WHERE material.bahan_id = v_material_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Bahan baku % tidak ditemukan', v_material_id
        USING ERRCODE = '22023';
    END IF;

    IF NULLIF(BTRIM(v_material_name::text), '') IS NULL
      OR NULLIF(BTRIM(v_material_unit::text), '') IS NULL THEN
      RAISE EXCEPTION 'Nama atau satuan bahan baku % belum lengkap', v_material_id
        USING ERRCODE = '22023';
    END IF;

    IF v_available IS NULL THEN
      RAISE EXCEPTION 'Stok bahan baku % belum tersedia', v_material_name
        USING ERRCODE = '22023';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.detail_bom AS detail
      WHERE detail.id_bom = p_id_bom
        AND detail.id_bahan = v_material_id
        AND NULLIF(BTRIM(detail.satuan::text), '') IS NOT NULL
        AND BTRIM(detail.satuan::text) <> BTRIM(v_material_unit::text)
    ) THEN
      RAISE EXCEPTION 'Satuan BOM tidak sesuai dengan satuan stok bahan %', v_material_name
        USING ERRCODE = '22023';
    END IF;

    SELECT COALESCE(SUM(detail.jumlah_kebutuhan), 0)
    INTO v_required_per_unit
    FROM public.detail_bom AS detail
    WHERE detail.id_bom = p_id_bom
      AND detail.id_bahan = v_material_id;

    v_required := v_required_per_unit * p_target_produksi;

    IF v_available < v_required THEN
      v_shortages := v_shortages || jsonb_build_array(
        jsonb_build_object(
          'bahan_id', v_material_id,
          'nama_bahan', v_material_name,
          'satuan', v_material_unit,
          'jumlah_dibutuhkan', v_required,
          'stok_tersedia', v_available,
          'kekurangan', v_required - v_available
        )
      );
    END IF;
  END LOOP;

  IF jsonb_array_length(v_shortages) > 0 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'shortages', v_shortages
    );
  END IF;

  INSERT INTO public.rencana_produksi (
    id_bom,
    periode,
    target_produksi,
    satuan,
    status_rencana
  )
  VALUES (
    p_id_bom,
    p_periode,
    p_target_produksi,
    p_satuan,
    'Aktif'
  )
  RETURNING * INTO v_plan;

  RETURN jsonb_build_object(
    'ok', true,
    'rencana', to_jsonb(v_plan)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_rencana_produksi_checked(text, text, numeric, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_rencana_produksi_checked(text, text, numeric, text)
  TO service_role;
