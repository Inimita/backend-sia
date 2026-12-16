# Dokumentasi API Siklus Pendapatan (`pendapatan`)

Dokumen ini menjadi referensi kontrak integrasi Frontend (`PendapatanView`, `CustomersDrawer`) <-> Backend untuk seluruh endpoint pada `/api/revenue/**`.

---

## 1. Konvensi Umum & CORS

- **Cycle ID:** `pendapatan`
- **Nominal Uang:** Seluruh nominal uang pada request dan response JSON menggunakan **IDR minor units** berupa **integer** (`100 = Rp1`).
  - Contoh: `Rp50.000.000,00` dikirim sebagai `5000000000`.
- **Tanggal & Waktu:**
  - Timestamp (`createdAt`, `updatedAt`, dll.) dikirim dalam format **UTC ISO-8601** (`2026-11-25T01:00:00.000Z`).
  - Tanggal bisnis (`soDate`, `dueDate`, dll.) dikirim dalam format **`YYYY-MM-DD`** (kalender `Asia/Jakarta`).
- **Optimistic Locking:** Semua endpoint mutasi update/action wajib menyertakan `expectedVersion` (integer `>= 1`). Ketidakcocokan versi dengan database menghasilkan HTTP `409 VERSION_CONFLICT`.
- **CORS Terisolasi (`REVENUE_ALLOWED_ORIGINS`):**
  - Konfigurasi daftar origin yang diizinkan melalui env `REVENUE_ALLOWED_ORIGINS` (dipisahkan koma).
  - Pada lingkungan non-production, jika `REVENUE_ALLOWED_ORIGINS` kosong, fallback otomatis ke:
    `http://localhost:3000,http://localhost:3001,https://ultrajaya.vercel.app`
  - Seluruh route mengekspor handler preflight `OPTIONS` (`204 No Content`) dan menempelkan header CORS (`Access-Control-Allow-Origin` dinamis + `Vary: Origin`, `Access-Control-Allow-Methods`, `Access-Control-Allow-Headers`, `Access-Control-Expose-Headers: X-Idempotent-Replayed`) baik pada response sukses `2xx`, replay idempotency, maupun error `4xx/5xx`.
- **Format Standar List (`200 OK`):**
  ```json
  {
    "items": [],
    "total": 0,
    "nextCursor": null
  }
  ```
- **Format Standar Error (`401` / `403` / `404` / `409` / `422`):**
  ```json
  {
    "code": "ERROR_CODE",
    "message": "Pesan yang mudah dipahami pengguna.",
    "fieldErrors": {}
  }
  ```

---

## 2. Katalog 9 Duty Resmi & Autentikasi Mode Isolasi

### 2.1. Pemetaan Role -> Duty (`DUTY_CATALOG`)

| Duty Code | Eligible Roles | Cakupan Aksi |
| :--- | :--- | :--- |
| `cycle:read` | `OPERATIONS_STAFF`, `FINANCE_STAFF`, `MANAGER_APPROVER` | Seluruh endpoint pembacaan `GET` (Customers, Sales Orders, Delivery Orders) |
| `sales_orders:write` | `OPERATIONS_STAFF` | Registrasi/edit profil customer & pembuatan Sales Order |
| `stock:verify` | `OPERATIONS_STAFF` | Verifikasi ketersediaan stok sisa SO (`verify-stock`) & konfirmasi/reservasi SO |
| `dispatches:write` | `OPERATIONS_STAFF` | Penerbitan Delivery Order (*partial/full*) & konfirmasi Signed DO |
| `sales_orders:approve` | `FINANCE_STAFF`, `MANAGER_APPROVER` | Aktivasi/update kredit & status customer, otorisasi kredit & diskon (wajib `notCreator`) |
| `customer_invoices:write` | `FINANCE_STAFF` | Penerbitan invoice pelanggan (Sesi 4) |
| `receipts_incoming:write` | `FINANCE_STAFF` | Pencatatan & alokasi penerimaan kas (Sesi 4) |
| `reconciliation:write` | `FINANCE_STAFF` | Persiapan rekonsiliasi bank/AR (Sesi 5) |
| `aging:approve` | `MANAGER_APPROVER` | Persetujuan aging / write-off / rekonsiliasi (Sesi 5) |

> `SYSTEM_ADMIN` dan `HR_PAYROLL_STAFF` tidak memiliki business duty pada siklus `pendapatan` dan selalu ditolak `403 SYSTEM_ADMIN_FORBIDDEN` pada endpoint bisnis.

> Akses lintas siklus `FINANCE_STAFF` bersifat read-only dan hanya berlaku pada endpoint laporan/jurnal yang ditandai untuk kebutuhan Laporan. Untuk siklus pendapatan, endpoint invoice, penerimaan kas, dan aging tetap `GET`; operasi tulis tetap memerlukan assignment dan duty masing-masing.

### 2.2. Header Mode Isolasi (`REVENUE_USE_CORE_STUBS="true"`)

| Header | Wajib | Contoh Nilai | Keterangan |
| :--- | :---: | :--- | :--- |
| `x-dev-user-id` | Ya | `11111111-1111-4111-8111-111111111111` | UUID v4 pengguna aktif |
| `x-dev-role` | Ya | `OPERATIONS_STAFF` \| `FINANCE_STAFF` \| `MANAGER_APPROVER` | Salah satu dari 5 role resmi |
| `x-dev-active` | Tidak | `true` (default) / `false` | Simulasi status keaktifan akun |
| `x-dev-cycles` | Tidak | `pendapatan` (default) | Daftar siklus aktif dipisahkan koma |
| `x-dev-duties` | Tidak | `cycle:read,sales_orders:write` | Override subset duty (tetap dibatasi matriks resmi role) |

---

## 3. Grup Endpoint: Customers (`/api/revenue/customers`)

### 3.1. `GET /api/revenue/customers` — Daftar Customer (+ `activeExposure`)

- **Required Duty (`pendapatan`):** `cycle:read`.
- **Query Parameters:**
  - `search` *(opsional)*: pencarian `customerCode` atau `customerName` (case-insensitive).
  - `status` *(opsional)*: `ACTIVE` | `INACTIVE` | `SUSPENDED`.
  - `customerType` *(opsional)*: `B2B` | `B2C` | `DISTRIBUTOR` | `RETAIL` | `CORPORATE`.
  - `region` *(opsional)*: filter wilayah.
  - `limit` *(opsional)*: `1..100` (default `20`).
  - `cursor` *(opsional)*: token `nextCursor` dari halaman sebelumnya.
- **Catatan `activeExposure`:** Dihitung secara batch tanpa N+1 query menggunakan rumus kanonik `max(0, Outstanding AR + Unbilled Released SO - Unallocated Validated Receipts)` dalam IDR minor units.
- **Response `200 OK`:**
  ```json
  {
    "items": [
      {
        "customerId": 1,
        "customerCode": "CUST-0001",
        "customerName": "PT Nusantara Jaya",
        "billingAddress": "Jl. Jend. Sudirman Kav. 10, Jakarta Pusat",
        "shippingAddress": "Kawasan Industri Jababeka Blok C2, Bekasi",
        "taxId": "01.234.567.8-901.000",
        "customerType": "B2B",
        "region": "JABODETABEK",
        "paymentTermDays": 30,
        "creditLimit": 5000000000,
        "activeExposure": 5400000000,
        "customerStatus": "ACTIVE",
        "version": 2,
        "createdAt": "2026-11-25T01:00:00.000Z",
        "updatedAt": "2026-11-25T01:05:00.000Z"
      }
    ],
    "total": 1,
    "nextCursor": null
  }
  ```

### 3.2. `POST /api/revenue/customers` — Registrasi Customer Baru

- **Required Duty (`pendapatan`):** `sales_orders:write` (`OPERATIONS_STAFF`).
- **Aturan Tambahan Kredit:** Default `paymentTermDays = 0`, `creditLimit = 0`, `activeExposure = 0`, dan `customerStatus = "ACTIVE"`. Apabila payload menyertakan `creditLimit > 0`, `paymentTermDays > 0`, atau `customerStatus !== "ACTIVE"` sementara actor tidak memegang duty `sales_orders:approve`, request ditolak dengan **`403 DUTY_FORBIDDEN`**.
- **Request Body:**
  ```json
  {
    "customerCode": "CUST-0001",
    "customerName": "PT Nusantara Jaya",
    "billingAddress": "Jl. Jend. Sudirman Kav. 10, Jakarta Pusat",
    "shippingAddress": "Kawasan Industri Jababeka Blok C2, Bekasi",
    "taxId": "01.234.567.8-901.000",
    "customerType": "B2B",
    "region": "JABODETABEK"
  }
  ```
- **Response `201 Created`:** Objek `CustomerDto` baru (`version: 1`, `creditLimit: 0`, `activeExposure: 0`).

### 3.3. `GET /api/revenue/customers/[customerId]` — Detail Customer

- **Required Duty (`pendapatan`):** `cycle:read`.
- **Path Param:** `customerId` wajib string bilangan bulat positif (`^\d+$`, `>= 1`).
- **Response `200 OK`:** Objek `CustomerDto` lengkap beserta `activeExposure`.

### 3.4. `PATCH /api/revenue/customers/[customerId]` — Update Profil & Pengaturan Kredit Customer

- **Required Duty (`pendapatan`):**
  - Mengubah field profil (`customerName`, `billingAddress`, `shippingAddress`, `taxId`, `customerType`, `region`) wajib memegang **`sales_orders:write`**.
  - Mengubah field kebijakan kredit/status (`creditLimit`, `paymentTermDays`, `customerStatus`) wajib memegang **`sales_orders:approve`** (`FINANCE_STAFF` / `MANAGER_APPROVER`).
- **Request Body (Contoh Aktivasi Kredit oleh `FINANCE_STAFF` / `MANAGER_APPROVER`):**
  ```json
  {
    "expectedVersion": 1,
    "creditLimit": 5000000000,
    "paymentTermDays": 30,
    "customerStatus": "ACTIVE"
  }
  ```
- **Response `200 OK`:** Objek `CustomerDto` terbaru dengan `version` bertambah `+1`.

---

## 4. Grup Endpoint: Sales Orders (`/api/revenue/sales-orders`)

> **Catatan Mode Isolasi (`REVENUE_USE_CORE_STUBS="true"`):** Katalog inventori stub menyediakan produk default dengan `productId`: `1` (stok tersedia `500`), `2` (stok tersedia `250`), dan `3` (stok tersedia `85` dari `100` on-hand dikurangi `10` reserved & `5` held).

### 4.1. `GET /api/revenue/sales-orders` — Daftar Sales Orders

- **Required Duty (`pendapatan`):** `cycle:read`.
- **Query Parameters:**
  - `status` *(opsional)*: `DRAFT` | `PENDING_APPROVAL` | `CONFIRMED` | `PROCESSING` | `PARTIALLY_DELIVERED` | `DELIVERED` | `COMPLETED` | `CANCELLED`.
  - `creditStatus` *(opsional)*: `NOT_REQUIRED` | `PENDING` | `APPROVED` | `REJECTED` | `ON_HOLD`.
  - `customerId` *(opsional)*: ID customer bulat positif.
  - `dateFrom` & `dateTo` *(opsional)*: filter rentang `soDate` (`YYYY-MM-DD`, wajib `dateTo >= dateFrom`).
  - `search` *(opsional)*: pencarian `soNumber` atau `customerPoNumber`.
  - `limit` *(opsional)*: `1..100` (default `20`).
  - `cursor` *(opsional)*: token cursor halaman sebelumnya.
- **Field UI:** Setiap item menyertakan `customerName` dan `createdByUserId` (selain `customer` dan `createdBy`).
- **Response `200 OK`:** `{ items: SalesOrderSummaryDto[], total, nextCursor }`.

### 4.2. `GET /api/revenue/sales-orders/[soId]` — Detail Lengkap Sales Order

- **Required Duty (`pendapatan`):** `cycle:read`.
- **Path Param:** `soId` wajib string angka bulat positif (`^\d+$`, `>= 1`).
- **Response `200 OK`:**
  ```json
  {
    "soId": 1,
    "soNumber": "SO-20261126-0001",
    "customerId": 1,
    "customerName": "PT Nusantara Jaya",
    "customer": {
      "customerId": 1,
      "customerCode": "CUST-0001",
      "customerName": "PT Nusantara Jaya",
      "customerStatus": "ACTIVE",
      "creditLimit": 5000000000,
      "paymentTermDays": 30
    },
    "createdByUserId": "11111111-1111-4111-8111-111111111111",
    "createdBy": "11111111-1111-4111-8111-111111111111",
    "soDate": "2026-11-26",
    "orderChannel": "DIRECT",
    "customerPoNumber": "PO-CUST-778",
    "subtotal": 6000000000,
    "discountAmount": 600000000,
    "totalAmount": 5400000000,
    "orderStatus": "PENDING_APPROVAL",
    "creditStatus": "PENDING",
    "version": 1,
    "createdAt": "2026-11-26T02:00:00.000Z",
    "updatedAt": "2026-11-26T02:00:00.000Z",
    "items": [
      {
        "soDetailId": 1,
        "soId": 1,
        "productId": 1,
        "quantity": 40,
        "unitPrice": 150000000,
        "lineTotal": 6000000000
      }
    ],
    "discountAuthorization": {
      "authId": 1,
      "soId": 1,
      "requestedDiscount": "10.00",
      "businessReason": "Diskon kontrak volume kuartal IV",
      "authorizedBy": null,
      "authorizedAt": null,
      "authStatus": "PENDING",
      "version": 1
    },
    "stockChecks": [
      {
        "checkId": 1,
        "soId": 1,
        "productId": 1,
        "qtySystem": 500,
        "qtyPhysical": 500,
        "qtyDifference": 0,
        "availabilityResult": "AVAILABLE",
        "checkedBy": "11111111-1111-4111-8111-111111111111",
        "checkDatetime": "2026-11-26T02:00:00.000Z"
      }
    ],
    "creditApproval": {
      "approvalId": 1,
      "soId": 1,
      "creditExposure": 5400000000,
      "remainingLimit": -400000000,
      "decision": "PENDING",
      "reviewedBy": null,
      "reviewDatetime": null,
      "notes": null,
      "version": 1
    }
  }
  ```

### 4.3. `POST /api/revenue/sales-orders` — Buat Sales Order Baru

- **Required Duty (`pendapatan`):** `sales_orders:write` (`OPERATIONS_STAFF`).
- **Headers Wajib:** `Idempotency-Key` (`8..128` karakter).

### 4.4. `POST /api/revenue/sales-orders/[soId]/discount-approval` — Otorisasi Diskon (> 5%)

- **Required Duty (`pendapatan`):** `sales_orders:approve` (`FINANCE_STAFF` atau `MANAGER_APPROVER`).
- **Headers Wajib:** `Idempotency-Key`.
- **Invariant:** `assertNotCreator` (`403 SOD_VIOLATION` jika `actor.userId === createdByUserId`), `expectedVersion` (`409 VERSION_CONFLICT`), dan status wajib `PENDING_APPROVAL` (`422`).

### 4.5. `POST /api/revenue/sales-orders/[soId]/credit-approval` — Persetujuan Kredit

- **Required Duty (`pendapatan`):** `sales_orders:approve` (`FINANCE_STAFF` atau `MANAGER_APPROVER`).
- **Headers Wajib:** `Idempotency-Key`.
- **Invariant:** `assertNotCreator` (`403 SOD_VIOLATION` jika `actor.userId === createdByUserId`), `expectedVersion` (`409 VERSION_CONFLICT`), dan status wajib `PENDING_APPROVAL` (`422`).

### 4.6. `POST /api/revenue/sales-orders/[soId]/confirm` — Konfirmasi SO & Reservasi Stok

- **Required Duty (`pendapatan`):** `stock:verify` atau `sales_orders:write` (khusus `OPERATIONS_STAFF`).
- **Headers Wajib:** `Idempotency-Key`.

### 4.7. `POST /api/revenue/sales-orders/[soId]/verify-stock` — Verifikasi Ketersediaan Stok Sisa SO

- **Required Duty (`pendapatan`):** `stock:verify` (`OPERATIONS_STAFF`).
- **Headers Wajib:** `Idempotency-Key`.
- **Aturan Bisnis:**
  - SO harus ditemukan (`404 SALES_ORDER_NOT_FOUND`) dan berstatus `CONFIRMED` atau `PARTIALLY_DELIVERED` (`409 INVALID_SO_STATUS` bila status lain).
  - Menghitung per item `orderedQty`, `alreadyShippedQty`, `remainingQty`, `availableStock`, `isSufficient`, `shortageQty`, dan `allSufficient`, sekaligus mencatat log ke tabel `public.stock_checks`.
- **Response `200 OK`:**
  ```json
  {
    "salesOrderId": 1,
    "soId": 1,
    "soNumber": "SO-20261126-0001",
    "orderStatus": "CONFIRMED",
    "warehouseId": null,
    "verifiedByUserId": "11111111-1111-4111-8111-111111111111",
    "verifiedAt": "2026-12-09T05:15:00.000Z",
    "allSufficient": true,
    "stockCheckIds": [2],
    "items": [
      {
        "salesOrderItemId": 1,
        "productId": 1,
        "sku": "PRD-0001",
        "orderedQty": 40,
        "alreadyShippedQty": 0,
        "remainingQty": 40,
        "availableStock": 500,
        "isSufficient": true,
        "shortageQty": 0,
        "availabilityResult": "AVAILABLE"
      }
    ]
  }
  ```


---

## 5. Grup Endpoint: Delivery Orders & Signed DO (`/api/revenue/delivery-orders`) — UC4

> **Prasyarat Migrasi:** Jalankan migrasi aditif `supabase/migrations/011_delivery_orders_uc4.sql` untuk mengaktifkan kolom metadata `created_by`, `dispatched_at`, `signed_by_user_id`, detail kendaraan armada (`vehicle_plate`, `driver_name`, `tracking_number`), tabel `public.revenue_stock_movements`, seed `carriers` default (`carrierId: 1..3`), serta fungsi transaksi atomik PL/pgSQL.

### 5.1. `GET /api/revenue/delivery-orders` — Daftar Delivery Orders

- **Required Duty (`pendapatan`):** `cycle:read`.
- **Query Parameters (opsional):**
  - `salesOrderId` (atau `soId`): filter berdasarkan ID Sales Order.
  - `customerId`: filter berdasarkan ID Customer.
  - `status`: `DRAFT` | `SCHEDULED` | `IN_TRANSIT` (alias `DISPATCHED`) | `DELIVERED` | `SIGNED` | `CANCELLED`.
  - `page` (`>= 1`) atau `cursor`, serta `limit` (`1..100`, default `20`).
- **Response `200 OK`:** `{ items: DeliveryOrderSummaryDto[], total, nextCursor }`.

### 5.2. `POST /api/revenue/delivery-orders` — Penerbitan Surat Jalan & Deduksi Stok Atomik

- **Required Duty (`pendapatan`):** `dispatches:write` (khusus `OPERATIONS_STAFF`).
- **Headers Wajib:** `Idempotency-Key` (`8..128` karakter).
- **Aturan Bisnis & Validasi:**
  1. SO harus ditemukan (`404 SALES_ORDER_NOT_FOUND`) dan berstatus `CONFIRMED` atau `PARTIALLY_DELIVERED` (selain itu ditolak **`409 INVALID_SO_STATUS`**).
  2. Kuantitas kirim tiap item wajib `> 0` dan tidak boleh melampaui sisa kuantitas SO yang belum terkirim (**`400 OVER_SHIPMENT_NOT_ALLOWED`**).
  3. Stok fisik layak kirim di gudang harus mencukupi (**`409 INSUFFICIENT_STOCK`** beserta rincian seluruh item yang kurang pada `message` dan `fieldErrors.items`).
  4. Mencatat `Delivery_Order` (`IN_TRANSIT`), item pengiriman, alokasi `Carrier`, mutasi keluar `Stock_Movement` (`OUT`), serta memperbarui status SO (`PARTIALLY_DELIVERED` jika pengiriman parsial, atau `PROCESSING` jika seluruh item telah diberangkatkan) secara atomik.
- **Request Body:**
  ```json
  {
    "salesOrderId": 1,
    "carrier": {
      "carrierName": "JNE Logistics",
      "vehiclePlate": "B 9451 UJ",
      "driverName": "Budi Santoso",
      "trackingNumber": "JNE-20261207-001",
      "route": "JABODETABEK"
    },
    "items": [
      {
        "productId": 1,
        "quantity": 20
      }
    ],
    "notes": "Pengiriman tahap pertama gudang Bekasi"
  }
  ```
- **Response `201 Created`:** Objek `DeliveryOrderDetailDto` lengkap beserta `stockMovementIds` & `stockMovements`.

### 5.3. `GET /api/revenue/delivery-orders/[id]` — Detail Lengkap Delivery Order

- **Required Duty (`pendapatan`):** `cycle:read`.
- **Response `200 OK`:** Detail DO termasuk `items`, `carrier`, `stockMovements`, dan `signedDo` (`null` jika belum ditandatangani). Mengembalikan `404 DELIVERY_ORDER_NOT_FOUND` bila ID tidak ada.

### 5.4. `POST /api/revenue/delivery-orders/[id]/sign` — Konfirmasi Bukti Terima (`Signed DO`)

- **Required Duty (`pendapatan`):** `dispatches:write` (khusus `OPERATIONS_STAFF`).
- **Headers Wajib:** `Idempotency-Key`.
- **Aturan Bisnis:**
  1. DO harus ada (`404 DELIVERY_ORDER_NOT_FOUND`) dan berstatus `IN_TRANSIT` (jika sudah `SIGNED`/`DELIVERED`/`CANCELLED` -> **`409 INVALID_DO_STATUS`**).
  2. Mengubah status DO menjadi `SIGNED` dan mengunci bukti tanda tangan (`receiverName`, `proofUrl`/`signedDocumentRef`, `signedAt`, `signedByUserId`) sebagai syarat *3-way matching* penerbitan Invoice di Sesi 4.
  3. Apabila seluruh kuantitas pada Sales Order induk telah terpenuhi oleh DO berstatus `SIGNED`, status Sales Order otomatis diperbarui menjadi **`DELIVERED`**.
- **Request Body:**
  ```json
  {
    "receiverName": "Hendra Wijaya (Kepala Gudang Pelanggan)",
    "proofUrl": "https://storage.ultrajaya.co.id/signed-do/DO-20261207-001.pdf",
    "notes": "Barang diterima lengkap dengan cap basah pelanggan"
  }
  ```
- **Response `200 OK`:** Objek `DeliveryOrderDetailDto` terbaru dengan `status: "SIGNED"` dan objek `signedDo` terisi lengkap.

---

## 6. Grup Endpoint: Billing / Customer Invoices, 3-Way Matching, & AR (`/api/revenue/invoices`) — Sesi 4

> **Prasyarat Migrasi:** Jalankan migrasi aditif `supabase/migrations/012_invoices_three_way_match_ar.sql` untuk mengaktifkan kolom metadata `so_id`, `tax_rate_bps`, `notes`, `issued_at`, `created_by`, kolom jejak `core_sync_*` pada `public.invoices`, tabel relasi multi-DO `public.invoice_delivery_orders`, serta fungsi transaksi atomik PL/pgSQL `public.rev_create_invoice_tx`.
>
> **Adapter Sinkronisasi Core (`transaksi` & `perhitungan_pajak`):** Dikonfigurasi melalui env `REVENUE_CORE_SYNC_MODE`:
> - `dry-run` *(default)*: Menghasilkan payload siap-pakai untuk tabel `transaksi` (`siklus = 'pendapatan'`) dan `perhitungan_pajak` tanpa bergantung pada ketersediaan tabel tim Core, sekaligus mem-posting jurnal piutang seimbang ke `journal.bridge.js` saat mode stub aktif.
> - `disabled`: Menonaktifkan sinkronisasi Core namun tetap melampirkan ringkasan payload preview.
> - `active` *(non-blocking)* / `strict`: Menulis langsung ke tabel `transaksi` dan `perhitungan_pajak` bila tersedia.

### 6.1. `POST /api/revenue/invoices/three-way-match` — Preview & Validasi Ketat 3-Way Matching

- **Required Duty (`pendapatan`):** `customer_invoices:write` (khusus `FINANCE_STAFF`).
- **Aturan Validasi 3-Way Matching Ketat:**
  1. Seluruh `deliveryOrderIds` wajib ditemukan (`404 DELIVERY_ORDER_NOT_FOUND`) dan berasal dari `salesOrderId` yang sama (**`400 DO_SO_MISMATCH`**).
  2. Seluruh DO wajib berstatus `SIGNED` dengan kelengkapan bukti terima (`signed_by_name`, `signed_do_file`, `signed_do_date`) (**`409 DO_NOT_SIGNED`**).
  3. Tidak boleh ada DO yang sudah pernah ditagih pada faktur aktif sebelumnya (`status <> 'CANCELLED'`) (**`409 DO_ALREADY_INVOICED`**).
  4. Bila klien mengirim array `items` untuk pencocokan draf angka klien, setiap `productId`, `quantity`, `unitPrice`, dan `lineTotal` wajib cocok persis dengan kuantitas terkirim pada *Signed DO* dan harga satuan final pada SO terkonfirmasi (**`422 THREE_WAY_MATCH_FAILED`** beserta rincian `fieldErrors.discrepancies`).
  5. Seluruh kalkulasi `subtotal`, alokasi proporsional `discountTotal` dari SO (tanpa *rounding drift* pada faktur pelunasan terakhir), `dpp`, `taxAmount` (`PPN` default `1100` bps = `11%`), dan `grandTotal` dihitung deterministik menggunakan `BigInt` (integer IDR minor units).
- **Request Body:**
  ```json
  {
    "salesOrderId": 1,
    "deliveryOrderIds": [1],
    "taxRateBps": 1100
  }
  ```
- **Response `200 OK`:** Hasil `matched: true`, rincian per item, `subtotal`, `discountTotal`, `dpp`, `taxRateBps`, `taxRate`, `taxAmount`, `grandTotal`, dan estimasi `dueDate` (`invoiceDate + customer.paymentTermDays`).

### 6.2. `POST /api/revenue/invoices` — Penerbitan Customer Invoice Atomik & AR Ledger

- **Required Duty (`pendapatan`):** `customer_invoices:write` (khusus `FINANCE_STAFF`).
- **Headers Wajib:** `Idempotency-Key` (`8..128` karakter).
- **Proses Bisnis Atomik:**
  1. Menjalankan mesin validasi *3-way matching* yang sama (mendukung penagihan parsial per *Signed DO* maupun penggabungan beberapa *Signed DO* milik satu SO).
  2. Membuat record `public.invoices` (`status = 'ISSUED'`, `paymentStatus = 'UNPAID'`, nomor format `INV-YYYYMMDD-XXXXXX`), `public.invoice_details`, tautan `public.invoice_delivery_orders`, serta jurnal mutasi Piutang Usaha pada `public.ar_ledgers` (`transaction_type = 'INVOICE'`, `debit = grandTotal`, `credit = 0`, `balance = prevBalance + grandTotal`) dalam satu transaksi atomik.
  3. Memastikan `credit-exposure.js` memindahkan porsi pra-pajak (`dpp`) dari `Unbilled Released SO` ke `Outstanding AR` (`grandTotal` termasuk PPN) sehingga **bebas *double counting***.
  4. Memanggil `syncInvoiceToCoreTransaction` pada `src/server/revenue/adapters/core-transaction.adapter.js`.
- **Request Body:**
  ```json
  {
    "salesOrderId": 1,
    "deliveryOrderIds": [1],
    "issuedAt": "2026-12-09",
    "taxRateBps": 1100,
    "notes": "Penagihan tahap 1 sesuai Signed DO"
  }
  ```
- **Response `201 Created`:** Objek `InvoiceDetailDto` lengkap beserta `threeWayMatchSummary`, `arLedgers`, dan `coreSyncStatus`.

### 6.3. `GET /api/revenue/invoices` — Daftar Customer Invoices

- **Required Duty (`pendapatan`):** `cycle:read` (`OPERATIONS_STAFF`, `FINANCE_STAFF`, `MANAGER_APPROVER`).
- **Query Parameters (opsional):**
  - `customerId`: filter berdasarkan ID Customer.
  - `salesOrderId` (atau `soId`): filter berdasarkan ID Sales Order.
  - `status`: `UNPAID` (dipetakan ke `ISSUED` pada enum DB) | `ISSUED` | `PARTIALLY_PAID` | `PAID` | `OVERDUE` | `WRITTEN_OFF` | `CANCELLED`.
  - `overdueOnly`: `true` | `false` (menyaring faktur belum lunas yang sudah melewati `dueDate`).
  - `page` (`>= 1`) atau `cursor`, serta `limit` (`1..100`, default `20`).
- **Response `200 OK`:** `{ items: InvoiceSummaryDto[], total, nextCursor }` lengkap dengan `customerName`, `soNumber`, `deliveryOrderIds`, `deliveryOrderNumbers`, `grandTotal`, `paidAmount`, `remainingBalance`, `dueDate`, `status`, `paymentStatus`, dan `createdByUserId`.

### 6.4. `GET /api/revenue/invoices/[id]` — Detail Lengkap Customer Invoice

- **Required Duty (`pendapatan`):** `cycle:read`.
- **Response `200 OK`:** Detail lengkap Invoice termasuk `items`, `deliveryOrderIds`, `deliveryOrderNumbers`, `grandTotal`, `paidAmount`, `remainingBalance`, `arLedgers`, dan `coreSyncStatus`. Mengembalikan `404 INVOICE_NOT_FOUND` bila ID tidak ditemukan.

---

## 7. Grup Endpoint: Penerimaan Kas — Cicilan & Multi-Invoice (`/api/revenue/cash-receipts`) — Sesi 5

> **Prasyarat Migrasi:** Jalankan migrasi aditif `supabase/migrations/013_cash_receipts_reconciliations_ar_aging.sql` untuk mengaktifkan kolom metadata `bank_account_ref`, `bank_reference_number` (unik), `reconciliation_status`, tabel `public.reconciliation_items`, tabel `public.ar_aging_reviews`, serta fungsi transaksi atomik PL/pgSQL `rev_create_cash_receipt_tx` & `rev_create_bank_reconciliation_tx`.

### 7.1. `GET /api/revenue/cash-receipts` & `GET /api/revenue/cash-receipts/[id]`

- **Required Duty (`pendapatan`):** `cycle:read`.
- **Query Parameters (list):** `customerId`, `invoiceId`, `reconciliationStatus` (`UNRECONCILED` | `RECONCILED`), `fromDate`, `toDate`, `page`, `limit`, `cursor`.
- **Response `200 OK`:** Daftar `{ items, total, nextCursor }` atau detail `CashReceiptDto` (`receiptNumber`, `customerName`, `paymentMethod`, `bankAccountRef`, `bankReferenceNumber`/`bankReference`, `totalAmount`, `allocations`, `reconciliationStatus`, `createdByUserId`). Mengembalikan `404 CASH_RECEIPT_NOT_FOUND` bila ID tidak ditemukan.

### 7.2. `POST /api/revenue/cash-receipts` — Pencatatan Penerimaan Kas Atomik (Cicilan / Multi-Invoice)

- **Required Duty (`pendapatan`):** `receipts_incoming:write` (khusus `FINANCE_STAFF`).
- **Headers Wajib:** `Idempotency-Key`.
- **Validasi Bisnis (`BigInt`):**
  1. `SUM(allocations[].amount)` wajib sama persis dengan `totalAmount` dan `> 0` (**`400 INVALID_ALLOCATION_SUM`**).
  2. Setiap invoice wajib milik `customerId` yang sama (**`400 INVOICE_CUSTOMER_MISMATCH`**) dan berstatus `ISSUED` (`UNPAID`), `PARTIALLY_PAID`, atau `OVERDUE` (**`409 INVALID_INVOICE_STATUS`**).
  3. Setiap `allocations[].amount` tidak boleh melebihi `invoice.remainingBalance` (**`400 OVERPAYMENT_NOT_ALLOWED`**).
  4. `bankReferenceNumber` tidak boleh duplikat dengan penerimaan kas aktif lain (**`409 DUPLICATE_BANK_REFERENCE`**).
  5. Secara atomik membuat `cash_receipts` (`VALIDATED`), `receipt_allocations`, mencatat `ar_ledgers` (`PAYMENT`), memperbarui status tiap invoice (`PARTIALLY_PAID` / `PAID`), serta menurunkan `activeExposure` pelanggan di `credit-exposure.js`.
- **Response `201 Created`:** `CashReceiptDto` + `updatedInvoices` + `updatedCustomerExposure` + `coreSyncStatus`.

---

## 8. Grup Endpoint: Rekonsiliasi Bank (`/api/revenue/reconciliations`) — Sesi 5

### 8.1. `GET /api/revenue/reconciliations` & `GET /api/revenue/reconciliations/[id]`

- **Required Duty (`pendapatan`):** `cycle:read`.
- **Query Parameters (list):** `bankAccountRef`, `period` (`YYYY-MM`), `page`, `limit`, `cursor`.
- **Response `200 OK`:** Daftar `{ items, total, nextCursor }` atau detail `ReconciliationDto` (`404 RECONCILIATION_NOT_FOUND` bila tidak ada).

### 8.2. `POST /api/revenue/reconciliations` — Proses Rekonsiliasi Mutasi Bank Atomik

- **Required Duty (`pendapatan`):** `reconciliation:write` (khusus `FINANCE_STAFF`).
- **Headers Wajib:** `Idempotency-Key`.
- **Validasi Bisnis (`BigInt`):**
  1. Setiap `matchedReceiptId` wajib ada (`404 CASH_RECEIPT_NOT_FOUND`) dan belum pernah direkonsiliasi di sesi lain (**`409 RECEIPT_ALREADY_RECONCILED`**).
  2. Setiap baris menghitung `varianceAmount = statementAmount - receipt.totalAmount` menggunakan `BigInt`: ditandai `MATCHED` bila selisih `0`, atau `DISCREPANCY` bila terdapat selisih (mis. biaya admin bank).
  3. Memperbarui `reconciliationStatus` seluruh `cash_receipt` terkait menjadi `RECONCILED`.
- **Response `201 Created`:** Ringkasan rekonsiliasi (`totalMatchedCount`, `totalDiscrepancyCount`, `totalSystemAmount`, `totalBankAmount`, `totalVariance`) beserta detail baris (`items` / `statementEntries`).

---

## 9. Grup Endpoint: Umur Piutang (AR Aging) & Persetujuan Tinjauan (`/api/revenue/ar-aging`) — Sesi 5

### 9.1. `GET /api/revenue/ar-aging` — Laporan Umur Piutang Berbasis `BigInt`

- **Required Duty (`pendapatan`):** `cycle:read`.
- **Query Parameters:** `asOfDate` (`YYYY-MM-DD`, default tanggal hari ini Asia/Jakarta), `customerId` (opsional).
- **Response `200 OK`:** Ringkasan `summary` / `buckets` (`current` `<= 0` hari, `days1To30` `1–30`, `days31To60` `31–60`, `days61To90` `61–90`, `over90` `> 90` hari, dan `totalOutstanding`) beserta rincian per pelanggan (`customers[]`).

### 9.2. `GET` & `POST /api/revenue/ar-aging/reviews` — Pengajuan Snapshot Tinjauan Umur Piutang

- **Required Duty (`pendapatan`):** `cycle:read` (`POST` wajib `Idempotency-Key`).
- **Proses Bisnis (`POST`):** Menyimpan snapshot immutable laporan umur piutang pada `asOfDate` dengan status `PENDING_APPROVAL` dan mencatat `createdByUserId`.
- **Response `201 Created`:** `ArAgingReviewDto` lengkap beserta `snapshot`.

### 9.3. `POST /api/revenue/ar-aging/reviews/[id]/approve` — Persetujuan Tinjauan (SoD Ketat)

- **Required Duty (`pendapatan`):** `aging:approve` (khusus `MANAGER_APPROVER`).
- **Headers Wajib:** `Idempotency-Key`.
- **Validasi Bisnis:**
  1. Tinjauan harus ada (`404 AR_AGING_REVIEW_NOT_FOUND`) dan berstatus `PENDING_APPROVAL` (**`409 INVALID_REVIEW_STATUS`**).
  2. **Segregation of Duties (`assertNotCreator`):** bila `actor.userId === review.createdByUserId` -> ditolak **`403 SOD_VIOLATION`**.
  3. Mendukung `decision`: `APPROVED` atau `REJECTED` beserta `approvalNotes` (wajib minimal 3 karakter jika `REJECTED`).
- **Response `200 OK`:** `ArAgingReviewDto` terbaru dengan `status`, `reviewedByUserId`, `reviewedAt`, dan `approvalNotes`.
