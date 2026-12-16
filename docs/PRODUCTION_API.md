# Production planning API

## Rencana produksi

`GET /api/produksi/rencana` returns saved plans and active BOM choices. Creating a plan requires `produksi:ppic:manage`.

`POST /api/produksi/rencana/validasi` checks the selected active BOM and target against current raw-material stock. Request:

```json
{
  "id_bom": "BOM-001",
  "target_produksi": 9000,
  "satuan": "karton"
}
```

Successful checks return `data.shortages`. Each shortage includes `bahan_id`, `nama_bahan`, `jumlah_dibutuhkan`, `stok_tersedia`, `kekurangan`, and the material `satuan`. An empty array means the current stock check passed; it is advisory because stock can change before save.

`POST /api/produksi/rencana` accepts the same fields plus `periode`, formatted as `Bulan Tahun - Week 1` through `Week 4` (for example, `Januari 2027 - Week 1`). Final availability validation and insertion run in one PostgreSQL function/transaction. `409 INSUFFICIENT_STOCK` returns the shortage details and does not insert a plan. `422` indicates invalid input or an inactive/incomplete BOM.

The target unit is persisted as `rencana_produksi.satuan` and returned through production-order/batch reads for HPP quantity context. BOM quantity calculations use the unit basis defined by the BOM; the API does not perform unit conversion.

## Jadwal MPS dan Order Produksi

Creating an order requires `production_line` and `shift_label`; the production line is taken from the product catalog, and the shift is selected when creating the order. The API generates `mps_code` from the saved plan's year, month, week, and order ID, so new MPS rows do not depend on fixture data for these fields.

## Otomatisasi jurnal produksi

The API creates balanced Draft journals for material, labor, and overhead costs when HPP is reviewed. It creates the finished-goods completion Draft when QC releases the batch; HPP must already be approved. Finance Staff can read and post these Drafts but cannot create or edit production journals. Abnormal-loss journals remain inactive until the system records an explicitly classified abnormal loss; reject quantity alone is not treated as abnormal.

Configure debit and credit accounts for each source at `PUT /api/siklus-produksi/akuntansi/jurnal/mapping` as System Admin. The mapping endpoint returns the COA options and current mappings. Both accounts must be selected or both left empty; an HPP/QC action that needs an unconfigured mapping returns an explicit validation error rather than silently skipping the journal.

## Database rollout

Apply `supabase/migrations/021_production_plan_stock_guard.sql` before deploying the updated API. It adds `rencana_produksi.satuan` and the service-role-only `create_rencana_produksi_checked` RPC. The RPC locks affected material rows, checks all BOM requirements, and inserts only if there are no shortages.

Apply `supabase/migrations/022_production_mps_schedule_and_journal_write_restriction.sql` to add MPS schedule columns and remove Finance Staff's manual production-journal write duty. The API also enforces this restriction independently of stored duty assignments.

Apply `supabase/migrations/023_production_journal_account_mapping.sql` to create the System Admin-managed COA mapping table. Configure the mappings before reviewing HPP or releasing QC batches.
