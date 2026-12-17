-- 026: harga standar bahan untuk HPP otomatis.
-- Nilai diturunkan dari biaya bahan historis per karton:
-- FC1L 24.480, COK250 29.520, TK300 20.880, KI250 23.040.
ALTER TABLE public.bahan
  ADD COLUMN IF NOT EXISTS harga_standar numeric(18, 2) NOT NULL DEFAULT 0
  CHECK (harga_standar >= 0);

UPDATE public.bahan AS b
SET harga_standar = v.harga
FROM (VALUES
  ('RM-001', 1500),   -- Fresh Milk / L
  ('RM-002', 6000),   -- Milk Powder / kg
  ('RM-003', 16400),  -- Bubuk Kakao / kg
  ('RM-004', 16800),  -- Daun Teh Jasmine & Gula / kg
  ('RM-005', 19200),  -- Kacang Hijau & Gula Aren / kg
  ('RM-006', 240)     -- Packaging Carton Aseptik / pcs
) AS v(kode, harga)
WHERE b.kode_bahan = v.kode
  AND b.harga_standar = 0;

NOTIFY pgrst, 'reload schema';
