-- Manual Script UC-10: Pemetaan Awal Atasan Langsung (karyawan.id_atasan)
-- CATATAN PENTING:
-- 1. File ini HANYA mencakup 11 karyawan yang pemetaannya sudah terkonfirmasi jelas.
-- 2. 6 karyawan yang masih membutuhkan konfirmasi (Siti, Ahmad, Kevin, Okta, Michael, Segara Alam)
--    TIDAK diisi di sini agar tidak menebak struktur organisasi.
-- 3. Jangan jalankan script ini sebelum direview dan disetujui.

BEGIN;

-- 1. Validasi pra-UPDATE: pastikan seluruh ID dan nama karyawan/atasan sesuai dengan database aktual.
DO $$
DECLARE
  v_count INT;
BEGIN
  SELECT COUNT(*) INTO v_count
  FROM public.karyawan
  WHERE (id_karyawan = 1  AND nama_karyawan = 'Budi Santoso')
     OR (id_karyawan = 3  AND nama_karyawan = 'Udin')
     OR (id_karyawan = 4  AND nama_karyawan = 'Julian')
     OR (id_karyawan = 5  AND nama_karyawan = 'Mia')
     OR (id_karyawan = 7  AND nama_karyawan = 'Kalea')
     OR (id_karyawan = 8  AND nama_karyawan = 'Bagas Pratama')
     OR (id_karyawan = 9  AND nama_karyawan = 'Sugatra')
     OR (id_karyawan = 11 AND nama_karyawan = 'Mila')
     OR (id_karyawan = 12 AND nama_karyawan = 'Michelle')
     OR (id_karyawan = 13 AND nama_karyawan = 'Ariliyah')
     OR (id_karyawan = 18 AND nama_karyawan = 'Serana');

  IF v_count <> 11 THEN
    RAISE EXCEPTION
      'Validasi gagal: ditemukan % dari 11 record karyawan yang diharapkan. Periksa ID dan nama karyawan terlebih dahulu.',
      v_count;
  END IF;
END $$;

-- 2. Pemetaan Divisi Finance
UPDATE public.karyawan SET id_atasan = 8    WHERE id_karyawan = 1;  -- Budi Santoso (Staff Keuangan Pengeluaran) -> Bagas Pratama
UPDATE public.karyawan SET id_atasan = 7    WHERE id_karyawan = 13; -- Ariliyah (Staff Keuangan Pendapatan) -> Kalea
UPDATE public.karyawan SET id_atasan = 9    WHERE id_karyawan = 12; -- Michelle (Staff Keuangan Penggajian) -> Sugatra
UPDATE public.karyawan SET id_atasan = 18   WHERE id_karyawan = 8;  -- Bagas Pratama (Manager Pengeluaran) -> Serana
UPDATE public.karyawan SET id_atasan = 18   WHERE id_karyawan = 7;  -- Kalea (Manager Pendapatan) -> Serana
UPDATE public.karyawan SET id_atasan = 18   WHERE id_karyawan = 9;  -- Sugatra (Manager Penggajian) -> Serana
UPDATE public.karyawan SET id_atasan = NULL WHERE id_karyawan = 18; -- Serana (Head of Finance) -> NULL (posisi tertinggi Finance)

-- 3. Pemetaan Divisi Operations
UPDATE public.karyawan SET id_atasan = 8    WHERE id_karyawan = 3;  -- Udin (Operations Staff / Pengeluaran) -> Bagas Pratama
UPDATE public.karyawan SET id_atasan = 7    WHERE id_karyawan = 4;  -- Julian (Sales Admin / Pendapatan) -> Kalea
UPDATE public.karyawan SET id_atasan = 11   WHERE id_karyawan = 5;  -- Mia (PPIC / Produksi) -> Mila
UPDATE public.karyawan SET id_atasan = NULL WHERE id_karyawan = 11; -- Mila (Manager Produksi) -> NULL (Manager Operations)

-- 4. Validasi pasca-UPDATE: pastikan tidak ada self-reference maupun siklus pada 11 karyawan terpetakan.
DO $$
DECLARE
  v_cycle_count INT;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.karyawan
    WHERE id_atasan IS NOT NULL AND id_atasan = id_karyawan
  ) THEN
    RAISE EXCEPTION 'Validasi gagal: terdeteksi self-reference pada id_atasan';
  END IF;

  WITH RECURSIVE hierarki AS (
    SELECT id_karyawan, id_atasan, ARRAY[id_karyawan] AS path, FALSE AS has_cycle
    FROM public.karyawan
    WHERE id_atasan IS NOT NULL
    UNION ALL
    SELECT h.id_karyawan, k.id_atasan, h.path || k.id_karyawan, k.id_karyawan = ANY(h.path)
    FROM hierarki h
    JOIN public.karyawan k ON k.id_karyawan = h.id_atasan
    WHERE NOT h.has_cycle AND k.id_atasan IS NOT NULL
  )
  SELECT COUNT(*) INTO v_cycle_count
  FROM hierarki
  WHERE has_cycle;

  IF v_cycle_count > 0 THEN
    RAISE EXCEPTION 'Validasi gagal: terdeteksi siklus pada relasi id_atasan';
  END IF;
END $$;

COMMIT;
