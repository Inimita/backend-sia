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
