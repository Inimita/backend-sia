-- Gelombang 1: perbaikan data RBAC dan reservasi stok yang menggantung.
-- Tanpa perubahan skema. Semua langkah idempoten dan tidak menghapus data historis.

-- 1. Ariliyah adalah Finance Pendapatan. Duty faktur penjualan dan penerimaan kas
--    hanya sah untuk FINANCE_STAFF, jadi role-nya disesuaikan. Assignment siklus
--    pendapatan beserta duty-nya tidak diubah.
update public.users u
set id_role = r_fin.id_role
from public.roles r_fin, public.roles r_old
where u.username = 'ariliyah'
  and r_fin.kode_role = 'FINANCE_STAFF'
  and r_old.id_role = u.id_role
  and r_old.kode_role = 'MANAGER_APPROVER';

-- 2. Konfirmasi penyimpanan batch lolos QC ke gudang: berikan duty storage:confirm
--    kepada QC Produksi (michael) pada assignment siklus produksi yang aktif.
insert into public.assignment_duties (id_assignment, id_duty, siklus, granted_at)
select ca.id_assignment, d.id_duty, 'produksi', now()
from public.users u
join public.cycle_assignments ca
  on ca.id_user = u.id_user and ca.siklus = 'produksi' and ca.is_active
join public.duties d
  on d.kode_duty = 'storage:confirm' and d.siklus = 'produksi'
where u.username = 'michael'
on conflict (id_assignment, id_duty) do nothing;

-- 3. SO uji 10.000 karton Ultra Milk Cokelat yang tidak pernah dikirim mengunci
--    seluruh stok produk tersebut. Batalkan (bukan hapus) hanya bila belum
--    memiliki surat jalan maupun faktur.
update public.sales_orders s
set order_status = 'CANCELLED',
    updated_at = now()
where s.so_number = 'SO-20261217-FAF1A7'
  and s.order_status = 'CONFIRMED'
  and not exists (select 1 from public.delivery_orders d where d.so_id = s.so_id)
  and not exists (select 1 from public.invoices i where i.so_id = s.so_id);
