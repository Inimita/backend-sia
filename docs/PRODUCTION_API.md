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

`POST /api/produksi/rencana` accepts the same fields plus `periode`, formatted as `Bulan Tahun`. Final availability validation and insertion run in one PostgreSQL function/transaction. `409 INSUFFICIENT_STOCK` returns the shortage details and does not insert a plan. `422` indicates invalid input or an inactive/incomplete BOM.

The target unit is persisted as `rencana_produksi.satuan` and returned through production-order/batch reads for HPP quantity context. BOM quantity calculations use the unit basis defined by the BOM; the API does not perform unit conversion.

## Database rollout

Apply `supabase/migrations/021_production_plan_stock_guard.sql` before deploying the updated API. It adds `rencana_produksi.satuan` and the service-role-only `create_rencana_produksi_checked` RPC. The RPC locks affected material rows, checks all BOM requirements, and inserts only if there are no shortages.
