-- Pemetaan akun COA default untuk jurnal otomatis siklus produksi.
-- Tanpa pemetaan ini, rilis QC dan pengesahan HPP batch selalu gagal
-- ("Pemetaan akun COA untuk ... belum dikonfigurasi").
-- Hanya mengisi baris yang masih kosong; pemetaan yang sudah diatur lewat
-- panel Jurnal Produksi tidak ditimpa.
with akun_kode as (
  select akun_id, akun_kode from public.akun
),
default_map(jenis_sumber, kode_debit, kode_kredit) as (
  values
    ('PRODUKSI_PEMAKAIAN_BAHAN', '1103', '1102'), -- BDP / Persediaan Bahan Baku
    ('PRODUKSI_TKL',             '1103', '5101'), -- BDP / Biaya Tenaga Kerja Langsung
    ('PRODUKSI_BOP',             '1103', '5102'), -- BDP / Biaya Overhead Pabrik
    ('PRODUKSI_PENYELESAIAN',    '1104', '1103')  -- Persediaan Barang Jadi / BDP
)
update public.production_journal_account_mapping m
set akun_debit_id = d.akun_id,
    akun_kredit_id = k.akun_id,
    updated_at = now()
from default_map dm
join akun_kode d on d.akun_kode = dm.kode_debit
join akun_kode k on k.akun_kode = dm.kode_kredit
where m.jenis_sumber = dm.jenis_sumber
  and m.akun_debit_id is null
  and m.akun_kredit_id is null;
