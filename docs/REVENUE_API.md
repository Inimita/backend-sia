# Dokumentasi API Siklus Pendapatan (`pendapatan`)

Dokumen ini menjadi referensi kontrak integrasi Frontend <-> Backend untuk seluruh endpoint pada `/api/revenue/**`.

---

## 1. Konvensi Umum

- **Cycle ID:** `pendapatan`
- **Nominal Uang:** Seluruh nominal uang pada request dan response JSON menggunakan **IDR minor units** berupa **integer** (`100 = Rp1`).
  - Contoh: `Rp50.000.000,00` dikirim sebagai `5000000000`.
- **Tanggal & Waktu:**
  - Timestamp (`createdAt`, `updatedAt`, dll.) dikirim dalam format **UTC ISO-8601** (`2026-11-25T01:00:00.000Z`).
  - Tanggal bisnis (`soDate`, `dueDate`, dll.) dikirim dalam format **`YYYY-MM-DD`** (kalender `Asia/Jakarta`).
- **Optimistic Locking:** Semua endpoint mutasi update/action wajib menyertakan `expectedVersion` (integer `>= 1`). Ketidakcocokan versi dengan database menghasilkan HTTP `409 VERSION_CONFLICT`.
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

## 2. Autentikasi Mode Isolasi (`REVENUE_USE_CORE_STUBS="true"`)

Selama pengembangan terisolasi sebelum modul Core disambungkan (migrasi `019`), kirimkan identitas actor melalui **HTTP Request Headers** (identitas di dalam body request selalu diabaikan):

| Header | Wajib | Contoh Nilai | Keterangan |
| :--- | :---: | :--- | :--- |
| `x-dev-user-id` | Ya | `11111111-1111-4111-8111-111111111111` | UUID v4 pengguna aktif |
| `x-dev-role` | Ya | `OPERATIONS_STAFF` \| `FINANCE_STAFF` \| `MANAGER_APPROVER` | Salah satu dari 5 role resmi (`SYSTEM_ADMIN` selalu ditolak untuk aksi bisnis) |
| `x-dev-active` | Tidak | `true` (default) / `false` | Simulasi status keaktifan akun |
| `x-dev-cycles` | Tidak | `pendapatan` (default) | Daftar siklus aktif dipisahkan koma |
| `x-dev-duties` | Tidak | `customers:read,customers:write` | Override subset duty (tetap dibatasi matriks resmi role) |

---

## 3. Grup Endpoint: Customers (`/api/revenue/customers`)

### 3.1. `GET /api/revenue/customers` — Daftar Customer

- **Required Duty (`pendapatan`):** salah satu dari `customers:read`, `revenue:read`, `receivables:read`, atau `credit:manage`.
- **Query Parameters:**
  - `search` *(opsional)*: pencarian `customerCode` atau `customerName` (case-insensitive).
  - `status` *(opsional)*: `ACTIVE` | `INACTIVE` | `SUSPENDED`.
  - `customerType` *(opsional)*: `B2B` | `B2C` | `DISTRIBUTOR` | `RETAIL` | `CORPORATE`.
  - `region` *(opsional)*: filter wilayah.
  - `limit` *(opsional)*: `1..100` (default `20`).
  - `cursor` *(opsional)*: token `nextCursor` dari halaman sebelumnya.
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

- **Required Duty (`pendapatan`):** `customers:write` (`OPERATIONS_STAFF`).
- **Aturan Tambahan Kredit:** Default `paymentTermDays = 0`, `creditLimit = 0`, dan `customerStatus = "ACTIVE"`. Apabila payload menyertakan `creditLimit > 0`, `paymentTermDays > 0`, atau `customerStatus !== "ACTIVE"` sementara actor tidak memegang duty `credit:manage`, request ditolak dengan **`403 DUTY_FORBIDDEN`**.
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
- **Response `201 Created`:** Objek `CustomerDto` baru dengan `version: 1`, `creditLimit: 0`, `paymentTermDays: 0`.
- **Contoh Error:**
  - `403 DUTY_FORBIDDEN` — non-manager mencoba mengatur `creditLimit > 0` saat registrasi.
  - `409 DUPLICATE_CUSTOMER_CODE` / `DUPLICATE_TAX_ID` — `customerCode` atau `taxId` sudah digunakan.
  - `422 VALIDATION_ERROR` — field wajib kosong atau tipe tidak sesuai.

### 3.3. `GET /api/revenue/customers/[customerId]` — Detail Customer

- **Required Duty (`pendapatan`):** salah satu dari `customers:read`, `revenue:read`, `receivables:read`, atau `credit:manage`.
- **Path Param:** `customerId` wajib string bilangan bulat positif (`^\d+$`, `>= 1`).
- **Response `200 OK`:** Objek `CustomerDto`.
- **Contoh Error:** `422 VALIDATION_ERROR` (jika `customerId` bukan angka positif), `404 CUSTOMER_NOT_FOUND`.

### 3.4. `PATCH /api/revenue/customers/[customerId]` — Update Profil & Pengaturan Kredit Customer

- **Required Duty (`pendapatan`):**
  - Mengubah field profil (`customerName`, `billingAddress`, `shippingAddress`, `taxId`, `customerType`, `region`) wajib memegang **`customers:write`**.
  - Mengubah field kebijakan kredit (`creditLimit`, `paymentTermDays`, `customerStatus`) wajib memegang **`credit:manage`** (`MANAGER_APPROVER`).
- **Request Body (Contoh Aktivasi Kredit oleh `MANAGER_APPROVER`):**
  ```json
  {
    "expectedVersion": 1,
    "creditLimit": 5000000000,
    "paymentTermDays": 30,
    "customerStatus": "ACTIVE"
  }
  ```
- **Response `200 OK`:** Objek `CustomerDto` terbaru dengan `version` bertambah `+1`.
- **Contoh Error:**
  - `403 DUTY_FORBIDDEN`:
    ```json
    {
      "code": "DUTY_FORBIDDEN",
      "message": "Perubahan creditLimit, paymentTermDays, atau customerStatus membutuhkan duty \"credit:manage\" pada siklus pendapatan.",
      "fieldErrors": {}
    }
    ```
  - `409 VERSION_CONFLICT`:
    ```json
    {
      "code": "VERSION_CONFLICT",
      "message": "Konflik versi pada Customer #1: expectedVersion=1, versi saat ini=2.",
      "fieldErrors": {}
    }
    ```
  - `422 VALIDATION_ERROR`:
    ```json
    {
      "code": "VALIDATION_ERROR",
      "message": "Validasi input gagal.",
      "fieldErrors": {
        "expectedVersion": ["expectedVersion minimal bernilai 1."],
        "creditLimit": ["creditLimit minimal bernilai 0."]
      }
    }
    ```


---

## 4. Grup Endpoint: Sales Orders (`/api/revenue/sales-orders`)

> **Catatan Mode Isolasi (`REVENUE_USE_CORE_STUBS="true"`):** Katalog inventori stub menyediakan produk default dengan `productId`: `1` (stok tersedia `500`), `2` (stok tersedia `250`), dan `3` (stok tersedia `85` dari `100` on-hand dikurangi `10` reserved & `5` held).

### 4.1. `GET /api/revenue/sales-orders` — Daftar Sales Orders

- **Required Duty (`pendapatan`):** salah satu dari `sales_orders:read`, `sales_orders:write`, `sales_orders:approve`, `credit:manage`, `dispatches:read`, atau `revenue:read`.
- **Query Parameters:**
  - `status` *(opsional)*: `DRAFT` | `PENDING_APPROVAL` | `CONFIRMED` | `PROCESSING` | `PARTIALLY_DELIVERED` | `DELIVERED` | `COMPLETED` | `CANCELLED`.
  - `creditStatus` *(opsional)*: `NOT_REQUIRED` | `PENDING` | `APPROVED` | `REJECTED` | `ON_HOLD`.
  - `customerId` *(opsional)*: ID customer bulat positif.
  - `dateFrom` & `dateTo` *(opsional)*: filter rentang `soDate` (`YYYY-MM-DD`, wajib `dateTo >= dateFrom`).
  - `search` *(opsional)*: pencarian `soNumber` atau `customerPoNumber`.
  - `limit` *(opsional)*: `1..100` (default `20`).
  - `cursor` *(opsional)*: token cursor halaman sebelumnya.
- **Response `200 OK`:** `{ items: SalesOrderSummaryDto[], total, nextCursor }`.

### 4.2. `GET /api/revenue/sales-orders/[soId]` — Detail Lengkap Sales Order

- **Required Duty (`pendapatan`):** salah satu dari `sales_orders:read`, `sales_orders:write`, `sales_orders:approve`, `credit:manage`, `dispatches:read`, atau `revenue:read`.
- **Path Param:** `soId` wajib string angka bulat positif (`^\d+$`, `>= 1`).
- **Response `200 OK`:**
  ```json
  {
    "soId": 1,
    "soNumber": "SO-20261126-0001",
    "customerId": 1,
    "customer": {
      "customerId": 1,
      "customerCode": "CUST-0001",
      "customerName": "PT Nusantara Jaya",
      "customerStatus": "ACTIVE",
      "creditLimit": 5000000000,
      "paymentTermDays": 30
    },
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
- **Headers Wajib:** `Idempotency-Key` (`8..128` karakter). Pengiriman ulang dengan key dan payload identik akan mengembalikan response semula dengan header `X-Idempotent-Replayed: true`.
- **Aturan Bisnis:**
  - Customer wajib berstatus `ACTIVE` (`422 CUSTOMER_NOT_ACTIVE` bila tidak).
  - Server menghitung seluruh `subtotal`, `discountAmount`, dan `totalAmount` menggunakan `money.bridge.js` (menolak field nominal total kiriman client).
  - Jika `discountRate > 5.00%`, field `discountReason` (min. 5 karakter) wajib disertakan dan sistem membuat record `discount_authorizations` (`PENDING`).
  - Jika proyeksi `Credit Exposure = Prior Exposure + totalAmount` melampaui `creditLimit` customer, sistem membuat record `credit_approvals` (`PENDING`) dan menetapkan `creditStatus = "PENDING"`.
  - `orderStatus` awal bernilai `"PENDING_APPROVAL"` bila salah satu approval dibutuhkan, atau `"DRAFT"` bila tidak ada approval yang dibutuhkan.
- **Request Body:**
  ```json
  {
    "soNumber": "SO-20261126-0001",
    "customerId": 1,
    "soDate": "2026-11-26",
    "orderChannel": "DIRECT",
    "customerPoNumber": "PO-CUST-778",
    "discountRate": "10.00",
    "discountReason": "Diskon kontrak volume kuartal IV",
    "items": [
      {
        "productId": 1,
        "quantity": 40,
        "unitPrice": 150000000
      }
    ]
  }
  ```
- **Response `201 Created`:** Objek `SalesOrderDetailDto` lengkap.

### 4.4. `POST /api/revenue/sales-orders/[soId]/discount-approval` — Otorisasi Diskon (> 5%)

- **Required Duty (`pendapatan`):** `sales_orders:approve` (`MANAGER_APPROVER`).
- **Headers Wajib:** `Idempotency-Key`.
- **Invariant Keamanan & Status:**
  - **Separation of Duties (`notCreator`):** Jika `actor.userId === so.createdBy`, ditolak **`403 SOD_VIOLATION`**.
  - Wajib menyertakan `expectedVersion` yang cocok dengan `so.version` (`409 VERSION_CONFLICT` jika berbeda).
  - `so.orderStatus` wajib masih `PENDING_APPROVAL` (`422 INVALID_ORDER_STATUS_FOR_APPROVAL` jika sudah `CANCELLED`, `DRAFT`, atau `CONFIRMED`).
  - Jika `decision === "REJECTED"`, `orderStatus` otomatis berubah menjadi `"CANCELLED"`.
- **Request Body:**
  ```json
  {
    "expectedVersion": 1,
    "decision": "APPROVED",
    "notes": "Margin masih memenuhi batas kebijakan kuartal IV."
  }
  ```
- **Response `200 OK`:** Objek `SalesOrderDetailDto` terbaru (`version` naik `+1`).

### 4.5. `POST /api/revenue/sales-orders/[soId]/credit-approval` — Persetujuan Kredit

- **Required Duty (`pendapatan`):** salah satu dari `sales_orders:approve` atau `credit:manage` (`MANAGER_APPROVER`).
- **Headers Wajib:** `Idempotency-Key`.
- **Invariant Keamanan & Status:**
  - **Separation of Duties (`notCreator`):** Jika `actor.userId === so.createdBy`, ditolak **`403 SOD_VIOLATION`**.
  - Wajib `expectedVersion` sesuai `so.version` (`409 VERSION_CONFLICT` bila tidak cocok).
  - `so.orderStatus` wajib `PENDING_APPROVAL` (`422 INVALID_ORDER_STATUS_FOR_APPROVAL` bila sudah `CANCELLED` atau status lain).
  - Jika `decision === "APPROVED"`, `creditStatus` menjadi `"APPROVED"`. Jika `"REJECTED"`, `creditStatus` menjadi `"REJECTED"` dan `orderStatus` menjadi `"CANCELLED"`.
- **Request Body:**
  ```json
  {
    "expectedVersion": 2,
    "decision": "APPROVED",
    "notes": "Disetujui berdasarkan histori pelunasan tepat waktu."
  }
  ```
- **Response `200 OK`:** Objek `SalesOrderDetailDto` terbaru (`version` naik `+1`).

### 4.6. `POST /api/revenue/sales-orders/[soId]/confirm` — Konfirmasi SO & Reservasi Stok

- **Required Duty (`pendapatan`):** khusus `sales_orders:write` (`OPERATIONS_STAFF`).
- **Headers Wajib:** `Idempotency-Key`.
- **Aturan Bisnis:**
  - `so.orderStatus` harus `DRAFT` atau `PENDING_APPROVAL`.
  - Seluruh otorisasi diskon (jika ada) wajib sudah `APPROVED`, dan `creditStatus` wajib `APPROVED` atau `NOT_REQUIRED` (`422 DISCOUNT_APPROVAL_REQUIRED` / `422 CREDIT_APPROVAL_REQUIRED` jika belum).
  - Melakukan reservasi stok secara atomik via `inventory.bridge.js` (`422 INSUFFICIENT_STOCK` jika stok tersedia tidak mencukupi) dan mengubah `orderStatus` menjadi `"CONFIRMED"`.
- **Request Body:**
  ```json
  {
    "expectedVersion": 3
  }
  ```
- **Response `200 OK`:** Objek `SalesOrderDetailDto` berstatus `"CONFIRMED"` (`version` naik `+1`).
