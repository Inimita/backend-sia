-- 027: seragamkan kode MRP bahan menjadi awalan RM (PK-001 -> RM-006).
-- Relasi memakai bahan_id, jadi penggantian kode tidak memutus data lain.
UPDATE public.bahan SET kode_bahan = 'RM-006' WHERE kode_bahan = 'PK-001';
