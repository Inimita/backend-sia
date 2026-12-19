-- Tahap 2 SIAK: tutup buku & kunci periode akuntansi.
-- Idempoten: aman dijalankan ulang. Tidak menghapus data apa pun.

-- 1. Siklus 'akuntansi' untuk jurnal penutup (bukan milik 4 siklus operasional).
alter table public.jurnal drop constraint if exists chk_jurnal_siklus;
alter table public.jurnal
  add constraint chk_jurnal_siklus check (
    (siklus)::text = any (array['pendapatan', 'pengeluaran', 'produksi', 'penggajian', 'akuntansi']::text[])
  );

create or replace function public.create_jurnal_atomic(
  p_siklus text,
  p_tanggal_jurnal date,
  p_deskripsi text,
  p_jenis_sumber text,
  p_sumber_id bigint,
  p_dibuat_oleh bigint,
  p_details jsonb
)
returns bigint
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_jurnal_id bigint;
  v_line jsonb;
  v_akun_id bigint;
  v_debit numeric(18, 2);
  v_kredit numeric(18, 2);
  v_total_debit numeric(18, 2) := 0;
  v_total_kredit numeric(18, 2) := 0;
  v_index int := 0;
begin
  if p_siklus is null or p_siklus not in ('pendapatan', 'pengeluaran', 'produksi', 'penggajian', 'akuntansi') then
    raise exception 'Siklus jurnal tidak valid: %', p_siklus;
  end if;
  if p_tanggal_jurnal is null then
    raise exception 'Tanggal jurnal wajib diisi';
  end if;
  if nullif(btrim(p_deskripsi), '') is null then
    raise exception 'Deskripsi jurnal wajib diisi';
  end if;
  if p_dibuat_oleh is null then
    raise exception 'Pembuat jurnal wajib diisi';
  end if;
  if p_details is null
     or jsonb_typeof(p_details) <> 'array'
     or jsonb_array_length(p_details) < 2 then
    raise exception 'Jurnal minimal memiliki dua baris (debit dan kredit)';
  end if;

  for v_line in select value from jsonb_array_elements(p_details)
  loop
    v_index := v_index + 1;
    v_akun_id := (v_line->>'akun_id')::bigint;
    v_debit := coalesce((v_line->>'debit')::numeric, 0);
    v_kredit := coalesce((v_line->>'kredit')::numeric, 0);

    if v_akun_id is null or not exists (
      select 1 from public.akun where akun_id = v_akun_id
    ) then
      raise exception 'Akun pada baris % tidak ditemukan', v_index;
    end if;
    if v_debit < 0 or v_kredit < 0 then
      raise exception 'Nilai debit/kredit pada baris % tidak boleh negatif', v_index;
    end if;
    if (v_debit > 0) = (v_kredit > 0) then
      raise exception 'Baris % harus berisi debit atau kredit saja (tidak boleh keduanya / kosong)', v_index;
    end if;

    v_total_debit := v_total_debit + v_debit;
    v_total_kredit := v_total_kredit + v_kredit;
  end loop;

  if v_total_debit <> v_total_kredit then
    raise exception 'Jurnal tidak seimbang: total debit % tidak sama dengan total kredit %',
      v_total_debit, v_total_kredit;
  end if;

  insert into public.jurnal (
    no_jurnal, tanggal_jurnal, deskripsi, jenis_sumber, sumber_id,
    status, dibuat_oleh, diposting_oleh, tanggal_posting, siklus
  )
  values (
    'JRN-' || to_char(p_tanggal_jurnal, 'YYYYMMDD') || '-' ||
      upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8)),
    p_tanggal_jurnal,
    btrim(p_deskripsi),
    coalesce(nullif(btrim(p_jenis_sumber), ''), 'JURNAL_UMUM'),
    p_sumber_id,
    'Draft',
    p_dibuat_oleh,
    null,
    null,
    p_siklus
  )
  returning jurnal_id into v_jurnal_id;

  insert into public.jurnal_detail (jurnal_id, akun_id, debit, kredit)
  select
    v_jurnal_id,
    (e.value->>'akun_id')::bigint,
    coalesce((e.value->>'debit')::numeric, 0),
    coalesce((e.value->>'kredit')::numeric, 0)
  from jsonb_array_elements(p_details) with ordinality as e(value, urutan)
  order by e.urutan;

  return v_jurnal_id;
end;
$function$;

-- 2. Akun Ekuitas (grup diambil dari kode grup, bukan id).
insert into public.akun (akun_kode, akun_nama, grup_akun_id, saldo_normal)
select v.kode, v.nama, g.grup_akun_id, 'Kredit'
from (values
  ('3101', 'Modal Disetor'),
  ('3102', 'Laba Ditahan'),
  ('3103', 'Ikhtisar Laba Rugi')
) as v(kode, nama)
join public.grup_akun g on g.grup_akun_kode = '3'
on conflict (akun_kode) do nothing;

-- 3. Periode akuntansi.
create table if not exists public.periode_akuntansi (
  id_periode serial primary key,
  tahun int not null,
  bulan int not null check (bulan between 1 and 12),
  status text not null default 'TERBUKA' check (status in ('TERBUKA', 'DITUTUP')),
  closed_by bigint references public.users(id_user),
  closed_at timestamptz,
  closing_jurnal_id bigint references public.jurnal(jurnal_id),
  catatan text,
  unique (tahun, bulan)
);

alter table public.periode_akuntansi enable row level security;

-- 4. Kunci periode: satu pintu untuk seluruh siklus. Jurnal pada bulan yang
--    sudah DITUTUP tidak dapat dibuat, diubah, atau dipindahkan.
create or replace function public.cek_periode_akuntansi_terbuka()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  if new.tanggal_jurnal is not null and exists (
    select 1 from public.periode_akuntansi p
    where p.tahun = extract(year from new.tanggal_jurnal)::int
      and p.bulan = extract(month from new.tanggal_jurnal)::int
      and p.status = 'DITUTUP'
  ) then
    raise exception 'Periode akuntansi % sudah ditutup', to_char(new.tanggal_jurnal, 'YYYY-MM');
  end if;

  if tg_op = 'UPDATE' and old.tanggal_jurnal is not null and exists (
    select 1 from public.periode_akuntansi p
    where p.tahun = extract(year from old.tanggal_jurnal)::int
      and p.bulan = extract(month from old.tanggal_jurnal)::int
      and p.status = 'DITUTUP'
  ) then
    raise exception 'Periode akuntansi % sudah ditutup', to_char(old.tanggal_jurnal, 'YYYY-MM');
  end if;

  return new;
end;
$function$;

drop trigger if exists trg_jurnal_kunci_periode on public.jurnal;
create trigger trg_jurnal_kunci_periode
  before insert or update on public.jurnal
  for each row execute function public.cek_periode_akuntansi_terbuka();

-- 5. Tutup buku atomik. Urutan: jurnal penutup dibuat & diposting selagi periode
--    masih TERBUKA, baru periode diubah menjadi DITUTUP. Baris periode dikunci
--    (FOR UPDATE) agar dua penutupan bersamaan tidak membuat dua jurnal penutup.
--    p_details dihitung backend; di sini dicocokkan ulang dengan saldo terkini.
create or replace function public.tutup_periode_akuntansi(
  p_tahun int,
  p_bulan int,
  p_actor_id bigint,
  p_details jsonb,
  p_catatan text default null
)
returns table (id_periode int, closing_jurnal_id bigint)
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_periode public.periode_akuntansi%rowtype;
  v_awal date;
  v_akhir date;
  v_jurnal_id bigint;
  v_expected jsonb;
  v_given jsonb;
begin
  if p_bulan not between 1 and 12 then
    raise exception 'Bulan periode tidak valid';
  end if;
  if p_actor_id is null then
    raise exception 'Penutup periode wajib diisi';
  end if;

  v_awal := make_date(p_tahun, p_bulan, 1);
  v_akhir := (v_awal + interval '1 month' - interval '1 day')::date;

  insert into public.periode_akuntansi (tahun, bulan)
  values (p_tahun, p_bulan)
  on conflict (tahun, bulan) do nothing;

  select * into v_periode
  from public.periode_akuntansi
  where tahun = p_tahun and bulan = p_bulan
  for update;

  if v_periode.status = 'DITUTUP' then
    raise exception 'Periode akuntansi % sudah ditutup', to_char(v_awal, 'YYYY-MM');
  end if;

  if exists (
    select 1 from public.jurnal
    where status = 'Draft' and tanggal_jurnal between v_awal and v_akhir
  ) then
    raise exception 'Masih ada jurnal Draft pada periode %', to_char(v_awal, 'YYYY-MM');
  end if;

  -- Saldo akun nominal (4xxx/5xxx) bulan ini, tanpa jurnal penutup.
  select coalesce(jsonb_object_agg(s.akun_id::text, s.saldo), '{}'::jsonb)
  into v_expected
  from (
    select jd.akun_id, sum(coalesce(jd.kredit, 0) - coalesce(jd.debit, 0)) as saldo
    from public.jurnal j
    join public.jurnal_detail jd on jd.jurnal_id = j.jurnal_id
    join public.akun a on a.akun_id = jd.akun_id
    where j.status = 'Diposting'
      and j.tanggal_jurnal between v_awal and v_akhir
      and coalesce(j.jenis_sumber, '') <> 'JURNAL_PENUTUP'
      and (a.akun_kode like '4%' or a.akun_kode like '5%')
    group by jd.akun_id
    having sum(coalesce(jd.kredit, 0) - coalesce(jd.debit, 0)) <> 0
  ) s;

  -- Jurnal penutup membalik saldo tsb: debit akun bersaldo kredit, kredit akun bersaldo debit.
  select coalesce(jsonb_object_agg(g.akun_id::text, g.saldo), '{}'::jsonb)
  into v_given
  from (
    select (e->>'akun_id')::bigint as akun_id,
           sum(coalesce((e->>'debit')::numeric, 0) - coalesce((e->>'kredit')::numeric, 0)) as saldo
    from jsonb_array_elements(coalesce(p_details, '[]'::jsonb)) e
    join public.akun a on a.akun_id = (e->>'akun_id')::bigint
    where a.akun_kode like '4%' or a.akun_kode like '5%'
    group by 1
  ) g;

  if v_expected <> v_given then
    raise exception 'Saldo periode % berubah saat ditutup, silakan ulangi', to_char(v_awal, 'YYYY-MM');
  end if;

  if jsonb_array_length(coalesce(p_details, '[]'::jsonb)) >= 2 then
    v_jurnal_id := public.create_jurnal_atomic(
      'akuntansi',
      v_akhir,
      'Jurnal penutup periode ' || to_char(v_awal, 'YYYY-MM'),
      'JURNAL_PENUTUP',
      null,
      p_actor_id,
      p_details
    );
    perform public.post_jurnal_atomic(v_jurnal_id, 'akuntansi', p_actor_id);
  end if;

  update public.periode_akuntansi p
  set status = 'DITUTUP',
      closed_by = p_actor_id,
      closed_at = now(),
      closing_jurnal_id = v_jurnal_id,
      catatan = nullif(btrim(coalesce(p_catatan, '')), '')
  where p.id_periode = v_periode.id_periode;

  return query select v_periode.id_periode, v_jurnal_id;
end;
$function$;

revoke all on function public.tutup_periode_akuntansi(int, int, bigint, jsonb, text) from public, anon, authenticated;
