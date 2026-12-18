-- Satu baris komponen biaya per batch.
-- Penyimpanan biaya HPP memakai upsert onConflict id_batch; tanpa constraint unik
-- ini Postgres menolak setiap simpan ("there is no unique or exclusion constraint
-- matching the ON CONFLICT specification"), sehingga HPP batch baru tidak bisa
-- disimpan maupun disahkan.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.biaya_produksi'::regclass
      and conname = 'biaya_produksi_id_batch_unique'
  ) then
    alter table public.biaya_produksi
      add constraint biaya_produksi_id_batch_unique unique (id_batch);
  end if;
end $$;
