-- Migration 0009: RLS Policies & Idempotent Dummy Data untuk Siklus Penggajian
-- Khusus Siklus Penggajian (tidak mengubah tabel siklus lain)

-- ============================================================================
-- 1. ROW LEVEL SECURITY (RLS) UNTUK TABEL SIKLUS PENGGAJIAN
-- ============================================================================

ALTER TABLE public.cuti_izin ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lembur ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.absensi ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evaluasi_kinerja ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.penggajian ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tunjangan ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.potongan ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.slip_gaji ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jurnal_penggajian ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.laporan_penggajian ENABLE ROW LEVEL SECURITY;

-- Policy untuk service_role (full access) dan authenticated users
DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'cuti_izin',
      'lembur',
      'absensi',
      'evaluasi_kinerja',
      'penggajian',
      'tunjangan',
      'potongan',
      'slip_gaji',
      'jurnal_penggajian',
      'laporan_penggajian'
    ])
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "allow_authenticated_all_%I" ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY "allow_authenticated_all_%I" ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true);',
      tbl, tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS "allow_service_role_all_%I" ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY "allow_service_role_all_%I" ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true);',
      tbl, tbl
    );
  END LOOP;
END $$;

-- ============================================================================
-- 2. DUMMY DATA AWAL SIKLUS PENGGAJIAN (IDEMPOTEN)
-- ============================================================================
-- Hanya dijalankan jika tabel penggajian masih kosong dan tabel karyawan sudah ada data

INSERT INTO public.penggajian (
  id_karyawan,
  bulan_periode,
  tahun_periode,
  gaji_pokok,
  total_tunjangan,
  upah_lembur,
  total_potongan,
  gaji_kotor,
  gaji_bersih,
  tgl_bayar
)
SELECT
  k.id_karyawan,
  11,
  2026,
  6500000,
  1250000,
  350000,
  450000,
  8100000,
  7650000,
  NULL
FROM public.karyawan k
WHERE NOT EXISTS (
  SELECT 1 FROM public.penggajian p
  WHERE p.id_karyawan = k.id_karyawan
    AND p.bulan_periode = 11
    AND p.tahun_periode = 2026
)
LIMIT 5;

-- Tunjangan default untuk data penggajian yang baru dibuat
INSERT INTO public.tunjangan (id_penggajian, jenis, jumlah)
SELECT p.id_penggajian, 'Tunjangan Transport & Makan', 1250000
FROM public.penggajian p
WHERE NOT EXISTS (
  SELECT 1 FROM public.tunjangan t WHERE t.id_penggajian = p.id_penggajian
);

-- Potongan default (BPJS & PPh21) untuk data penggajian yang baru dibuat
INSERT INTO public.potongan (id_penggajian, jenis, keterangan, jumlah)
SELECT p.id_penggajian, 'BPJS & PPh21', 'Potongan BPJS Kesehatan, Ketenagakerjaan & PPh21', 450000
FROM public.penggajian p
WHERE NOT EXISTS (
  SELECT 1 FROM public.potongan pt WHERE pt.id_penggajian = p.id_penggajian
);

-- Slip gaji otomatis untuk periode yang ada
INSERT INTO public.slip_gaji (id_penggajian, no_slip, tgl_terbit)
SELECT
  p.id_penggajian,
  'SLIP-' || p.tahun_periode || LPAD(p.bulan_periode::text, 2, '0') || '-' || LPAD(p.id_penggajian::text, 4, '0'),
  CURRENT_DATE
FROM public.penggajian p
WHERE NOT EXISTS (
  SELECT 1 FROM public.slip_gaji s WHERE s.id_penggajian = p.id_penggajian
)
ON CONFLICT (no_slip) DO NOTHING;
