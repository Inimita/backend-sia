# Backend Contract — Siklus Pendapatan (`pendapatan`)

## 1. Identity & Authorization Model
- **Roles:** `SYSTEM_ADMIN`, `OPERATIONS_STAFF`, `FINANCE_STAFF`, `HR_PAYROLL_STAFF`, `MANAGER_APPROVER`.
- **Cycle ID:** `pendapatan`.
- **Default Authorization Rule:** `active === true` AND `role` eligible AND explicit `cycle: "pendapatan"` assignment AND exact `duty` match.
- **Cross-cycle Finance reads:** `FINANCE_STAFF` may read designated report/journal GET endpoints across cycles without per-cycle assignments. This is read-only: Finance is explicitly denied report/journal mutations, while other roles retain their assigned role and duty checks. Individual payroll/bank data remain protected.

### Pemetaan Duties Siklus `pendapatan`
- **`OPERATIONS_STAFF`:** `cycle:read`, `customers:read`, `customers:write`, `sales_orders:read`, `sales_orders:write`, `dispatches:read`, `dispatches:write`, `returns:read`, `returns:write`, `returns:inspect`.
- **`FINANCE_STAFF`:** `cycle:read`, `revenue:read`, `customer_invoices:read`, `customer_invoices:write`, `receivables:read`, `receipts_incoming:read`, `receipts_incoming:write`, `receipts_incoming:validate`, `writeoffs:read`, `writeoffs:recommend`, `reconciliation:read`, `reconciliation:write`.
- **`MANAGER_APPROVER`:** `cycle:read`, `revenue:read`, `credit:manage`, `sales_orders:approve`, `credit_notes:write`, `writeoffs:approve`, `reconciliation:approve`.
- **`SYSTEM_ADMIN`:** Manajemen user & assignment saja; tidak otomatis mendapat hak approval bisnis.

## 2. Alur Bisnis Kanonik (Order-to-Cash)
1. **Customer & Credit:** Registrasi customer -> aktivasi kredit, limit kredit (IDR minor units), & termin pembayaran (`credit:manage`).
2. **Sales Order:** Input SO & item. Jika diskon > 5%, wajib approval `MANAGER_APPROVER`.
3. **Stock Check & Reservation:** Cek stok tersedia (eksklusi `qty_reserved` dan `qty_held`) lalu reservasi.
4. **Credit Approval:** Hitung `Credit Exposure = Outstanding AR Invoices + Unbilled Released SO - Unallocated Receipts`. Tahan SO jika melewati `credit_limit`.
5. **Delivery Order & Signed Evidence:** Pick/pack/dispatch -> catat bukti terima bertanda tangan (`signedByName`, `signedDoFile`, `signedDoDate`, `signedAt`) -> status `SIGNED`.
6. **Customer Invoice:** Terbitkan invoice hanya jika DO berstatus `SIGNED` -> catat ke `ar_ledgers`.
7. **Cash Receipt & Allocation:** Catat bukti bayar & alokasi parsial ke invoice (anti *over-allocation*) -> validasi terhadap `bank_statements` (`receipts_incoming:validate`).
8. **Returns & Credit Notes:** Klaim retur -> inspeksi QC (`GOOD_RESELLABLE` vs `DAMAGED`/`EXPIRED`/`SCRAP` masuk `qty_held`) -> terbitkan `credit_notes`.
9. **Bad Debt Write-Off:** Rekomendasi piutang macet (`writeoffs:recommend`) -> otorisasi (`writeoffs:approve`) -> posting jurnal beban piutang tak tertagih.
10. **GL Posting & Bank Reconciliation:** Posting jurnal double-entry (koreksi hanya via reversal) -> persiapan rekonsiliasi (`reconciliation:write`) -> approval (`reconciliation:approve`).

## 3. Standard API Conventions
- **List:** `{ "items": [], "total": 0, "nextCursor": null }`
- **Error:** `{ "code": "ERROR_CODE", "message": "Human readable message", "fieldErrors": {} }`
- **Status Codes:** `401` (unauthenticated), `403` (forbidden / SoD violation), `409` (`expectedVersion` conflict), `422` (validation / business rule violation).
- **Money:** IDR minor units (`100 = Rp1`).
- **Dates:** Timestamps in UTC ISO-8601; business dates in `YYYY-MM-DD` (Asia/Jakarta).

## 4. Read-only Finance Reports and Journals

- `GET /api/siklus-pendapatan/akuntansi/jurnal` and
  `GET /api/siklus-pendapatan/akuntansi/jurnal/{id}` read only journals whose
  `siklus` is `pendapatan`. Optional `periode=YYYY-MM` selects a month.
- Finance Staff may use the designated Finance read guard across cycles;
  other roles require their exact `journals:read` assignment. These routes
  expose no create, update, delete, approval, verification, or posting method.
- Finance Staff are denied create/update/post endpoints for journals and
  reports even if a mutation duty is present; this does not change other roles'
  authorization flow.
- Payroll totals and journal summaries use
  `GET /api/penggajian/payroll/summary` and
  `GET /api/penggajian/jurnal/ringkasan`. Person-level payroll/journal data
  requires `salary:read`; Finance without that duty receives only summaries.
