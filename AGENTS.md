# AGENTS.md — Backend Siklus Pendapatan (Mode Isolasi)

## 1. Scope & Tech Stack
- **Domain:** KHUSUS Siklus Pendapatan (`pendapatan` / Order-to-Cash).
- **Runtime:** Next.js App Router Route Handlers menggunakan **JavaScript ESM (`.js`)**. Jangan buat file `.ts`/`.tsx` baru dan jangan membuat server Express/Fastify terpisah.
- **Dependensi Resmi:** `zod` **v4 (`^4.6.7`)** dan `@supabase/supabase-js` **v2**.
- **Aturan Zod v4 (WAJIB):**
  - Ambil `fieldErrors` menggunakan `z.flattenError(result.error).fieldErrors` (JANGAN pakai `error.flatten()`).
  - Pesan error kustom menggunakan `{ error: "pesan" }` (JANGAN pakai `required_error` / `invalid_type_error`).

## 2. Batas Isolasi Folder (TIDAK BOLEH DILANGGAR)
- **HANYA boleh membuat/mengubah file di:**
  - `app/api/revenue/**`
  - `src/server/revenue/**`
  - `supabase/migrations/01*.sql`
  - `docs/REVENUE_API.md`
- **DILARANG menyentuh:**
  - UI Frontend (`src/features/**`, `src/components/**`, `src/app/(workspace)/**`)
  - Folder Core bersama (`src/server/shared/**`)
  - Folder siklus lain (`pengeluaran`, `produksi`, `penggajian`)
  - Folder historis `archive/sqlite/`

## 3. Aturan Core Bridge (`src/server/revenue/core-bridge/`)
Karena modul Core bersama belum final, DILARANG mengimpor dari `src/server/shared/**` atau melakukan query langsung ke tabel Core (`app_users`, `cycle_assignments`, `audit_logs`, `idempotency_keys`, `inventories`, `journals`) di dalam service/repository pendapatan.
Semua ketergantungan ke Core WAJIB melewati 6 file adaptor di `src/server/revenue/core-bridge/`:
1. `auth.bridge.js` — verifikasi session, cek `active`, cek `role + cycle('pendapatan') + duty`, dan `notCreator`.
2. `money.bridge.js` — konversi IDR minor units (`integer`, `100 = Rp1`) <-> string `NUMERIC(18,2)` DB.
3. `idempotency.bridge.js` — validasi & penyimpanan header `Idempotency-Key`.
4. `inventory.bridge.js` — cek stok tersedia, reservasi stok, pengurangan stok, dan karantina stok retur (`qty_held`).
5. `journal.bridge.js` — pembuatan, posting (wajib balance), dan reversal jurnal GL.
6. `audit.bridge.js` — pencatatan `audit_logs` (append-only).

## 4. Kontrak Auth, API & Data
- **5 Role Resmi:** `SYSTEM_ADMIN`, `OPERATIONS_STAFF`, `FINANCE_STAFF`, `HR_PAYROLL_STAFF`, `MANAGER_APPROVER`. Jangan pernah gunakan nama role lama (`SALES_ADMIN`, `AR`, `FAM`, `CREDIT_MANAGER`, dll.) di kode.
- **Actor Server-Side:** Selalu ambil `actor` dari session server terverifikasi (`auth.bridge.js`), JANGAN pernah percaya `role` atau `userId` dari request body. `SYSTEM_ADMIN` tidak pernah otomatis memiliki hak approval bisnis.
- **Format Response List:** `{ items, total, nextCursor }`.
- **Format Response Error:** `{ code, message, fieldErrors? }` dengan HTTP status `401`, `403`, `409`, atau `422`.
- **Optimistic Locking:** Semua endpoint mutasi (`PATCH`/`PUT`/action) wajib menerima `expectedVersion` dan mengembalikan `409 Conflict` jika versi di DB tidak cocok.
- **Idempotency:** Semua mutasi finansial (invoice, receipt, allocation, credit note, write-off, journal) wajib menyertakan header `Idempotency-Key`.
- **Nominal Uang:** Transport JSON menggunakan **IDR minor units** (integer, `100 = Rp1`). Jangan lakukan kalkulasi uang dengan floating-point `Number()`.
- **Tanggal & Waktu:** Timestamp disimpan/dikirim dalam UTC ISO; tanggal bisnis (`soDate`, `dueDate`, dll.) dalam format `YYYY-MM-DD` (kalender Asia/Jakarta).
- **Bukti Dokumen:** `signedDoFile` dan `proofReference` divalidasi sebagai `z.string().trim().min(3)` (URL atau kode referensi).
- **Keamanan Env:** Jangan pernah mengirim atau mengimpor `SUPABASE_SERVICE_ROLE_KEY` ke kode browser.

## 5. Non-Negotiable Invariants Pendapatan
1. `notCreator`: Pembuat dokumen tidak boleh menyetujui dokumen yang sama (`403`).
2. Diskon > 5% wajib melalui `discount_authorizations` dan approval `MANAGER_APPROVER`.
3. `CustomerInvoice` tidak boleh dibuat sebelum `DeliveryOrder` berstatus `SIGNED` dengan bukti tanda tangan lengkap (`422`).
4. Alokasi pembayaran parsial (`receipt_allocations`) tidak boleh melebihi nilai `cash_receipt` maupun sisa tagihan `invoice` setelah `credit_notes` (`422`).
5. Jurnal GL wajib balance (`debit === credit`, minimal 2 baris) dan koreksi hanya lewat reversal.
6. Tidak ada hard `DELETE` untuk dokumen keuangan dan `audit_logs`.

## 6. Dokumentasi Wajib
Setiap selesai membangun satu grup endpoint, perbarui `docs/REVENUE_API.md` (Method, URL, required duty, request/response DTO, contoh error) agar tim frontend bisa langsung melakukan integrasi.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
