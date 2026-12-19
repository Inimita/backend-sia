-- Tahap 3 SIAK: rekonsiliasi bank akun 1101 Kas/Bank.
-- Idempoten dan non-destruktif. Tidak menyentuh tabel rekonsiliasi milik
-- modul Pendapatan (reconciliations, reconciliation_items, bank_statements).

-- 1. Pelengkap migrasi 033: RPC tutup buku dipanggil backend dengan service_role.
grant execute on function public.tutup_periode_akuntansi(int, int, bigint, jsonb, text) to service_role;

-- 2. Akun penyesuaian bank. Grup diambil dari kode grup, bukan id. Grup kode '4'
--    (Pendapatan) belum ada di COA live, jadi dibuat bila belum ada.
--    Id diisi eksplisit (max + 1) karena baris grup lama dibuat dengan id manual,
--    sehingga sequence identity bisa tertinggal.
insert into public.grup_akun (grup_akun_id, grup_akun_kode, grup_akun_nama)
select coalesce(max(grup_akun_id), 0) + 1, '4', 'PENDAPATAN'
from public.grup_akun
having not exists (select 1 from public.grup_akun where grup_akun_kode = '4');

insert into public.akun (akun_kode, akun_nama, grup_akun_id, saldo_normal)
select '4201', 'Pendapatan Jasa Giro / Bunga Bank', g.grup_akun_id, 'Kredit'
from public.grup_akun g
where g.grup_akun_kode = '4'
on conflict (akun_kode) do nothing;

insert into public.akun (akun_kode, akun_nama, grup_akun_id, saldo_normal)
select '5106', 'Beban Administrasi Bank', g.grup_akun_id, 'Debit'
from public.grup_akun g
where g.grup_akun_kode = '5'
on conflict (akun_kode) do nothing;

-- 3. Header sesi rekonsiliasi.
create table if not exists public.rekonsiliasi_bank (
  id_rekonsiliasi serial primary key,
  akun_id bigint not null references public.akun(akun_id),
  periode_awal date not null,
  periode_akhir date not null,
  saldo_rekening_koran numeric(18, 2) not null,
  saldo_buku_besar numeric(18, 2) not null,
  selisih numeric(18, 2) not null,
  status text not null default 'DRAFT' check (status in ('DRAFT', 'SESUAI', 'DISESUAIKAN')),
  catatan text,
  dibuat_oleh bigint references public.users(id_user),
  disetujui_oleh bigint references public.users(id_user),
  disetujui_at timestamptz,
  created_at timestamptz not null default now(),
  check (periode_awal <= periode_akhir)
);

alter table public.rekonsiliasi_bank enable row level security;

-- 4. Mutasi rekening koran per sesi.
create table if not exists public.rekonsiliasi_bank_item (
  id_item serial primary key,
  id_rekonsiliasi int not null references public.rekonsiliasi_bank(id_rekonsiliasi) on delete cascade,
  tanggal date not null,
  deskripsi text not null,
  referensi_bank text,
  nominal numeric(18, 2) not null check (nominal > 0),
  arah text not null check (arah in ('MASUK', 'KELUAR')),
  status_cocok text not null default 'BELUM_COCOK'
    check (status_cocok in ('COCOK', 'BELUM_COCOK', 'PERLU_PENYESUAIAN')),
  jurnal_detail_id bigint references public.jurnal_detail(jurnal_detail_id)
);

alter table public.rekonsiliasi_bank_item enable row level security;

create index if not exists idx_rekonsiliasi_bank_item_sesi
  on public.rekonsiliasi_bank_item (id_rekonsiliasi);

-- Satu baris buku besar hanya boleh dicocokkan ke satu mutasi rekening koran.
create unique index if not exists uq_rekonsiliasi_bank_item_jurnal_detail
  on public.rekonsiliasi_bank_item (jurnal_detail_id)
  where jurnal_detail_id is not null;

-- 5. Penyesuaian bank atomik: item dikunci (FOR UPDATE) agar penyesuaian yang sama
--    tidak terposting dua kali. Jurnal dibuat lewat create_jurnal_atomic dan
--    diposting lewat post_jurnal_atomic (masuk buku_besar), lalu baris 1101-nya
--    ditautkan ke item. Trigger kunci periode tetap berlaku.
--    KELUAR: Dr 5106 / Cr 1101. MASUK: Dr 1101 / Cr 4201.
create or replace function public.catat_penyesuaian_bank(
  p_id_item int,
  p_actor_id bigint,
  p_deskripsi text default null
)
returns table (jurnal_id bigint, jurnal_detail_id bigint)
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_item public.rekonsiliasi_bank_item%rowtype;
  v_status text;
  v_kas bigint;
  v_lawan bigint;
  v_jurnal_id bigint;
  v_detail_id bigint;
  v_details jsonb;
begin
  select * into v_item
  from public.rekonsiliasi_bank_item
  where id_item = p_id_item
  for update;
  if not found then
    raise exception 'Item rekening koran tidak ditemukan';
  end if;

  select status into v_status
  from public.rekonsiliasi_bank
  where id_rekonsiliasi = v_item.id_rekonsiliasi
  for update;
  if v_status <> 'DRAFT' then
    raise exception 'Rekonsiliasi sudah difinalisasi';
  end if;
  if v_item.status_cocok = 'COCOK' or v_item.jurnal_detail_id is not null then
    raise exception 'Item sudah dicocokkan atau sudah memiliki penyesuaian';
  end if;

  select akun_id into v_kas from public.akun where akun_kode = '1101';
  select akun_id into v_lawan from public.akun
  where akun_kode = case when v_item.arah = 'KELUAR' then '5106' else '4201' end;
  if v_kas is null or v_lawan is null then
    raise exception 'Akun penyesuaian bank belum tersedia';
  end if;

  if v_item.arah = 'KELUAR' then
    v_details := jsonb_build_array(
      jsonb_build_object('akun_id', v_lawan, 'debit', v_item.nominal, 'kredit', 0),
      jsonb_build_object('akun_id', v_kas, 'debit', 0, 'kredit', v_item.nominal)
    );
  else
    v_details := jsonb_build_array(
      jsonb_build_object('akun_id', v_kas, 'debit', v_item.nominal, 'kredit', 0),
      jsonb_build_object('akun_id', v_lawan, 'debit', 0, 'kredit', v_item.nominal)
    );
  end if;

  v_jurnal_id := public.create_jurnal_atomic(
    'akuntansi',
    v_item.tanggal,
    coalesce(nullif(btrim(coalesce(p_deskripsi, '')), ''),
      'Penyesuaian bank: ' || v_item.deskripsi),
    'PENYESUAIAN_BANK',
    v_item.id_item,
    p_actor_id,
    v_details
  );
  perform public.post_jurnal_atomic(v_jurnal_id, 'akuntansi', p_actor_id);

  select jd.jurnal_detail_id into v_detail_id
  from public.jurnal_detail jd
  where jd.jurnal_id = v_jurnal_id and jd.akun_id = v_kas
  order by jd.jurnal_detail_id
  limit 1;

  update public.rekonsiliasi_bank_item
  set jurnal_detail_id = v_detail_id,
      status_cocok = 'COCOK'
  where id_item = v_item.id_item;

  return query select v_jurnal_id, v_detail_id;
end;
$function$;

revoke all on function public.catat_penyesuaian_bank(int, bigint, text) from public, anon, authenticated;
grant execute on function public.catat_penyesuaian_bank(int, bigint, text) to service_role;
