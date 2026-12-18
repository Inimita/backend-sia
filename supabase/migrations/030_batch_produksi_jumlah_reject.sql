-- Jumlah reject batch disimpan sebagai angka, bukan hanya teks catatan QC,
-- agar bisa dijumlahkan di laporan produksi dan perhitungan HPP.
alter table public.batch_produksi
  add column if not exists jumlah_reject integer not null default 0
  check (jumlah_reject >= 0);

-- Isi dari catatan hasil produksi lama ("... | Jumlah reject: N").
update public.batch_produksi b
set jumlah_reject = sub.reject
from (
  select distinct on (q.id_batch)
    q.id_batch,
    (regexp_match(q.hasil, 'Jumlah reject:\s*(\d+)'))[1]::integer as reject
  from public.pemeriksaan_qc q
  where q.jenis_pemeriksaan = 'Hasil Produksi'
    and q.hasil ~ 'Jumlah reject:\s*\d+'
  order by q.id_batch, q.id_pemeriksaan desc
) sub
where b.id_batch = sub.id_batch
  and b.jumlah_reject = 0;
