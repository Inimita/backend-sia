-- Migrasi 016: Privilege Hardening & Pembersihan Policy RLS Khusus Tabel UC-10
-- CATATAN: File ini disiapkan untuk direview sebelum dijalankan secara manual di Supabase.
--          Tidak mengubah default privileges global, tabel lain, fungsi RPC, maupun integrasi PPh 21.

BEGIN;

-- 1. Cabut seluruh privilege langsung pada kedua tabel UC-10 dari PUBLIC, anon, authenticated, dan service_role.
REVOKE ALL ON TABLE public.evaluasi_kinerja FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.evaluasi_kinerja_log FROM PUBLIC, anon, authenticated, service_role;

-- 2. Berikan hanya privilege SELECT kepada service_role pada kedua tabel.
--    Seluruh operasi tulis tetap melalui 4 RPC SECURITY DEFINER (milik postgres).
GRANT SELECT ON TABLE public.evaluasi_kinerja TO service_role;
GRANT SELECT ON TABLE public.evaluasi_kinerja_log TO service_role;

-- 3. Pastikan RLS tetap aktif pada kedua tabel.
ALTER TABLE public.evaluasi_kinerja ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evaluasi_kinerja_log ENABLE ROW LEVEL SECURITY;

-- 4. Hapus policy permisif lama pada evaluasi_kinerja.
--    Tidak membuat policy baru untuk service_role karena rolbypassrls = true.
DROP POLICY IF EXISTS allow_authenticated_all_evaluasi_kinerja ON public.evaluasi_kinerja;
DROP POLICY IF EXISTS allow_service_role_all_evaluasi_kinerja ON public.evaluasi_kinerja;

COMMIT;
