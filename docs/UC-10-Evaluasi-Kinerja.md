# Dokumentasi Implementasi UC-10 — Evaluasi Kinerja (SIA UltraJaya / UltraOps)

> **Status Dokumen:** Dokumentasi teknis final implementasi backend **UC-10 Evaluasi Kinerja** berdasarkan source code, skema database, migration, dan hasil pengujian aktual di `backend-sia/`.  
> **Status Implementasi:** Backend & migration `015`–`016` selesai dan terverifikasi; **UAT belum selesai** (menunggu pemetaan resmi `karyawan.id_atasan` untuk 17 karyawan).

---

## 1. Deskripsi UC-10

### 1.1 Tujuan dan Ruang Lingkup
**UC-10 (Evaluasi Kinerja)** bertujuan menyediakan alur penilaian kinerja karyawan per periode (`YYYY-MM`) yang terstruktur, akuntabel, dan memiliki jejak audit (*audit trail*), serta menjadi prasyarat bisnis yang terhubung dengan siklus penggajian.

Ruang lingkup implementasi saat ini mencakup:
- Pengelolaan data evaluasi kinerja (`Draft`) oleh atasan langsung.
- Pengiriman hasil penilaian (`Submit`) kepada HR Payroll Staff.
- Pemeriksaan, pengembalian (`Return`), dan validasi final (`Validate`) oleh HR Payroll Staff.
- Pencatatan riwayat setiap aktivitas dan transisi status ke tabel audit `evaluasi_kinerja_log`.
- Pengamanan akses berbasis kepemilikan atasan langsung, otorisasi duty `kpi:validate`, dan hak akses minimum (*least privilege*) pada database.

### 1.2 Aktor yang Terlibat
1. **Atasan Langsung** (karyawan yang terhubung dengan akun pengguna aktif dan tercatat sebagai `karyawan.id_atasan` dari karyawan yang dinilai): membuat, mengubah, menghapus (`Draft`), dan mengirim (`Submit`) evaluasi bawahan langsungnya.
2. **HR Payroll Staff** (role `HR_PAYROLL_STAFF` dengan assignment aktif pada siklus `penggajian` dan duty `kpi:validate`): memeriksa seluruh evaluasi, mengembalikan evaluasi yang perlu diperbaiki (`Return`), atau memvalidasi evaluasi (`Validate`).

### 1.3 Batasan Fitur yang Belum Diimplementasikan
- **Detail indikator & rumus KPI:** Indikator sementara (kinerja/capaian kerja, kedisiplinan, dan kepatuhan) belum memiliki bobot, skala, maupun rumus baku sehingga tabel `evaluasi_kpi_detail` belum dibuat; penilaian masih menggunakan `skor_kinerja` (0–100) dan `keterangan_evaluasi`.
- **Pemetaan struktur organisasi (`karyawan.id_atasan`):** Seluruh 17 data karyawan masih memiliki `id_atasan = NULL` menunggu keputusan resmi struktur organisasi.
- **Pengalihan penilai (*Reassign*):** Mekanisme pengalihan evaluasi `Draft`/`Returned` ketika atasan berganti di tengah periode (aksi `REASSIGN` pada log) dicatat sebagai pengembangan terpisah di masa mendatang.
- **Akses ESS karyawan:** Karyawan biasa belum memiliki endpoint untuk melihat hasil evaluasinya sendiri.
- **Gate `Validated_HR` pada payroll:** `generateDraftPenggajian` belum diwajibkan memeriksa `status = 'Validated_HR'` (ditunda sampai pemetaan `id_atasan` dan UAT selesai).

---

## 2. Aturan Bisnis

1. **Penilaian oleh Atasan Langsung:**
   - Setiap karyawan memiliki satu atasan langsung melalui kolom self-referencing `karyawan.id_atasan`.
   - Atasan tidak dapat menilai dirinya sendiri (`id_karyawan <> id_atasan`).
   - Pada operasi ubah (`PATCH`), hapus (`DELETE`), dan kirim (`Submit`), penilai harus merupakan **penilai asli** (`evaluasi.id_penilai === loggedInKaryawan.id_karyawan`) **dan** masih menjadi **atasan langsung aktif** (`targetKaryawan.id_atasan === loggedInKaryawan.id_karyawan`). Atasan baru tidak otomatis mengambil alih evaluasi lama.
2. **Validasi atau Pengembalian oleh HR Payroll:**
   - HR Payroll (`HR_PAYROLL_STAFF` dengan `kpi:validate`) hanya dapat melakukan `Validate` atau `Return`, serta **tidak dapat mengubah `skor_kinerja`** secara langsung.
   - Validator HR tidak diperbolehkan memvalidasi atau mengembalikan evaluasi miliknya sendiri.
   - Pengembalian (`Return`) wajib disertai catatan pengembalian (`catatan_validasi_hr`).
3. **Perbaikan dan Pengiriman Ulang (*Re-submit*):**
   - Evaluasi berstatus `Returned` hanya dapat diperbaiki oleh penilai asli dan dikirim ulang ke `Submitted`.
   - Saat dikirim ulang, `catatan_validasi_hr` dan `id_validator_hr` pada data aktif dibersihkan (`NULL`), sementara riwayat pengembalian dan identitas validator sebelumnya tetap tersimpan permanen di `evaluasi_kinerja_log`.
4. **Alur Status Evaluasi:**

| Status | Keterangan | Aksi yang Diizinkan |
|---|---|---|
| `Draft` | Evaluasi awal dibuat oleh atasan langsung. | Ubah (`PATCH`), Hapus (`DELETE`), Kirim (`Submit` → `Submitted`). |
| `Submitted` | Evaluasi telah dikirim ke HR dan menunggu pemeriksaan. | Kembalikan (`Return` → `Returned`), Validasi (`Validate` → `Validated_HR`). |
| `Returned` | Evaluasi dikembalikan HR ke atasan untuk perbaikan. | Ubah (`PATCH` oleh penilai asli), Kirim ulang (`Submit` → `Submitted`). |
| `Validated_HR` | Evaluasi telah divalidasi HR (status final/terkunci). | Tidak dapat diubah, dikembalikan, disubmit ulang, atau dihapus. |

5. **Keunikan Periode & Format:**
   - Satu karyawan hanya boleh memiliki **satu evaluasi per periode** (`UNIQUE (id_karyawan, periode_evaluasi)`), dengan format periode wajib `YYYY-MM`.
6. **Indikator KPI:**
   - Indikator umum yang direncanakan mencakup kinerja/capaian kerja, kedisiplinan, dan kepatuhan, namun **bobot, skala, dan rumus KPI terperinci belum ditetapkan**.

---

## 3. Struktur Database

### 3.1 Tabel `public.karyawan`
- **Kolom baru:** `id_atasan INT NULL REFERENCES public.karyawan(id_karyawan) ON DELETE SET NULL` (bertipe `INT` identik dengan PK `karyawan.id_karyawan`).
- **Constraint & Index:**
  - `chk_karyawan_id_atasan_not_self`: `CHECK (id_atasan IS NULL OR id_atasan <> id_karyawan)`
  - `idx_karyawan_id_atasan` pada `(id_atasan)`.
- **Kondisi saat ini:** Nilai `id_atasan` seluruh 17 karyawan masih `NULL` karena pemetaannya menunggu konfirmasi struktur organisasi resmi.

### 3.2 Tabel `public.evaluasi_kinerja`
- **Kolom existing:** `id_evaluasi` (`BIGINT` PK), `id_karyawan` (`INT` FK `fk_evaluasi_karyawan`), `periode_evaluasi` (`VARCHAR(30)`), `skor_kinerja` (`NUMERIC`), `keterangan_evaluasi` (`TEXT`).
- **Kolom tambahan (Migration 015):**
  - `id_penilai INT NULL REFERENCES public.karyawan(id_karyawan) ON DELETE SET NULL`
  - `id_validator_hr INT NULL REFERENCES public.karyawan(id_karyawan) ON DELETE SET NULL`
  - `status VARCHAR(30) NOT NULL DEFAULT 'Draft'`
  - `catatan_validasi_hr TEXT NULL`
  - `tgl_dinilai TIMESTAMPTZ NULL`, `tgl_disubmit TIMESTAMPTZ NULL`, `tgl_divalidasi TIMESTAMPTZ NULL`
- **Constraint:**
  - `chk_evaluasi_status`: `CHECK (status IN ('Draft', 'Submitted', 'Returned', 'Validated_HR'))`
  - `chk_evaluasi_periode_format`: `CHECK (periode_evaluasi ~ '^\d{4}-(0[1-9]|1[0-2])$')`
  - `uq_evaluasi_karyawan_periode`: `UNIQUE (id_karyawan, periode_evaluasi)`

### 3.3 Tabel `public.evaluasi_kinerja_log`
- **Tujuan:** Menyimpan jejak audit permanen setiap aksi (`CREATE`, `UPDATE`, `SUBMIT`, `RETURN`, `VALIDATE`, `DELETE`).
- **Kolom utama:** `id_log` (`BIGSERIAL` PK), `id_evaluasi` (`BIGINT NULL`, `ON DELETE SET NULL`), `id_evaluasi_snapshot` (`BIGINT NOT NULL`), `id_karyawan_target` (`INT NOT NULL`), `periode_evaluasi` (`VARCHAR(30)`), `id_aktor_karyawan` (`INT NOT NULL`), `id_aktor_user` (`INT NOT NULL`), `aksi` (`VARCHAR(30)`), `status_sebelum` (`VARCHAR(30)`), `status_sesudah` (`VARCHAR(30)`), `catatan` (`TEXT`), `created_at` (`TIMESTAMPTZ`).
- **Perlindungan riwayat:** Tidak menggunakan `ON DELETE CASCADE` maupun `ON DELETE SET NULL` pada identitas aktor (`id_aktor_karyawan`, `id_aktor_user`) sehingga snapshot audit tetap utuh meskipun baris `Draft` dihapus.

---

## 4. Database Migration

| Migration | Tujuan Utama |
|---|---|
| [015_uc10_evaluasi_kinerja_workflow.sql](file:///c:/Users/mita/Tugas_SIA/backend-sia/supabase/migrations/015_uc10_evaluasi_kinerja_workflow.sql) | Menambahkan `karyawan.id_atasan`, kolom workflow & constraint pada `evaluasi_kinerja`, tabel audit `evaluasi_kinerja_log`, duty `kpi:validate` untuk `HR_PAYROLL_STAFF` (tanpa role baru & tanpa `SYSTEM_ADMIN`), serta 4 RPC transaksi atomik dalam satu blok `BEGIN; ... COMMIT;`. |
| [016_uc10_privilege_hardening.sql](file:///c:/Users/mita/Tugas_SIA/backend-sia/supabase/migrations/016_uc10_privilege_hardening.sql) | Mencabut seluruh hak akses langsung (`PUBLIC`, `anon`, `authenticated`, `service_role`) pada `evaluasi_kinerja` dan `evaluasi_kinerja_log`, memberikan hanya hak `SELECT` kepada `service_role`, mempertahankan RLS aktif, dan menghapus policy permisif lama (`allow_authenticated_all_evaluasi_kinerja` dan `allow_service_role_all_evaluasi_kinerja`). |

---

## 5. RPC dan Keamanan

Keempat fungsi RPC didefinisikan sebagai `SECURITY DEFINER SET search_path = public`, dimiliki oleh `postgres`, hanya di-`GRANT EXECUTE` kepada `service_role`, dan di-`REVOKE ALL` dari `PUBLIC`, `anon`, serta `authenticated`:

| Nama RPC | Parameter Utama | Validasi & Transaksi Atomik |
|---|---|---|
| `create_evaluasi_atomic` | `p_id_aktor_user`, `p_id_aktor_karyawan`, `p_id_karyawan`, `p_periode_evaluasi`, `p_skor_kinerja`, `p_keterangan_evaluasi` | Verifikasi user aktif & kecocokan `karyawan.id_user`, tolak menilai diri sendiri, pastikan `id_atasan = p_id_aktor_karyawan`, insert `Draft` dengan `id_penilai = p_id_aktor_karyawan`, catat log `'CREATE'`. |
| `update_evaluasi_atomic` | `p_id_aktor_user`, `p_id_aktor_karyawan`, `p_id_evaluasi`, `p_set_skor_kinerja`, `p_skor_kinerja`, `p_set_keterangan_evaluasi`, `p_keterangan_evaluasi` | Kunci baris `FOR UPDATE`, pastikan `status IN ('Draft', 'Returned')`, penilai asli & atasan aktif, update field hanya jika flag `p_set_* = TRUE` (mendukung `null` vs `undefined`), catat log `'UPDATE'`. |
| `transition_evaluasi_status_atomic` | `p_id_aktor_user`, `p_id_aktor_karyawan`, `p_id_evaluasi`, `p_aksi` (`SUBMIT`/`RETURN`/`VALIDATE`), `p_catatan` | Untuk `SUBMIT`: pastikan `skor_kinerja` terisi, penilai asli & atasan aktif, bersihkan `catatan_validasi_hr` & `id_validator_hr`. Untuk `RETURN`/`VALIDATE`: *defense-in-depth* cek `HR_PAYROLL_STAFF` + `role_duties` + `cycle_assignments` aktif + `assignment_duties` (`kpi:validate`). Catat log transisi. |
| `delete_evaluasi_atomic` | `p_id_aktor_user`, `p_id_aktor_karyawan`, `p_id_evaluasi` | Kunci baris `FOR UPDATE`, pastikan `status = 'Draft'`, penilai asli & atasan aktif, dan belum terhubung ke `penggajian`; catat log `'DELETE'` dengan `id_evaluasi_snapshot`, lalu hapus baris `Draft`. |

**Privilege tabel setelah Migration 016:**
- `anon` & `authenticated`: tidak memiliki privilege langsung pada `evaluasi_kinerja` maupun `evaluasi_kinerja_log` (`permission denied`).
- `service_role`: hanya memiliki `SELECT` langsung pada kedua tabel; seluruh operasi tulis dipaksa melewati 4 RPC `SECURITY DEFINER`.

---

## 6. Implementasi Backend

### 6.1 Daftar Endpoint API UC-10

| Method & Endpoint | Autentikasi / Otorisasi | Fungsi |
|---|---|---|
| `GET /api/penggajian/evaluasi` | `requireAuthenticatedKaryawan()` + cek `authorizeDuty(..., "kpi:validate")` | HR (`kpi:validate`) melihat semua; atasan hanya melihat evaluasi bawahan langsungnya. |
| `POST /api/penggajian/evaluasi` | `requireAuthenticatedKaryawan()` + verifikasi `id_atasan` | Membuat evaluasi `Draft` untuk bawahan langsung. |
| `GET /api/penggajian/evaluasi/[id]` | `requireAuthenticatedKaryawan()` + cek `authorizeDuty(..., "kpi:validate")` | HR melihat detail apa pun; atasan hanya melihat detail bawahan langsungnya (`403` jika bukan). |
| `PATCH /api/penggajian/evaluasi/[id]` | `requireAuthenticatedKaryawan()` + verifikasi penilai asli & `id_atasan` | Mengubah `skor_kinerja` / `keterangan_evaluasi` saat status `Draft` atau `Returned`. |
| `DELETE /api/penggajian/evaluasi/[id]` | `requireAuthenticatedKaryawan()` + verifikasi penilai asli & `id_atasan` | Menghapus evaluasi berstatus `Draft` yang belum dipakai payroll. |
| `POST /api/penggajian/evaluasi/[id]/submit` | `requireAuthenticatedKaryawan()` + verifikasi penilai asli & `id_atasan` | Mengirim evaluasi ke HR (`Draft`/`Returned` → `Submitted`). |
| `POST /api/penggajian/evaluasi/[id]/return` | `requireAuthorization("penggajian", "kpi:validate")` | HR mengembalikan evaluasi ke penilai (`Submitted` → `Returned`, wajib `catatan`). |
| `POST /api/penggajian/evaluasi/[id]/validate` | `requireAuthorization("penggajian", "kpi:validate")` | HR memvalidasi evaluasi (`Submitted` → `Validated_HR`). |

### 6.2 Alur Repository, Service, Validasi, & Penanganan Error
- **Autentikasi & Otorisasi:** [lib/auth/authorize.ts](file:///c:/Users/mita/Tugas_SIA/backend-sia/lib/auth/authorize.ts) menyediakan `requireAuthenticatedKaryawan()` (validasi sesi Supabase, `users.is_active`, dan relasi `karyawan.id_user`) serta `requireAuthorization()` untuk duty HR.
- **Validasi Input:** [evaluasi.schema.ts](file:///c:/Users/mita/Tugas_SIA/backend-sia/modules/penggajian/evaluasi/evaluasi.schema.ts) memvalidasi `periode_evaluasi` (`YYYY-MM`), rentang `skor_kinerja` (`0–100`), serta kewajiban `catatan` saat `Return`.
- **Repository:** [evaluasi.repository.ts](file:///c:/Users/mita/Tugas_SIA/backend-sia/modules/penggajian/evaluasi/evaluasi.repository.ts) menggunakan `supabaseAdmin` untuk `SELECT` (dengan hint relasi `karyawan!fk_evaluasi_karyawan(...)`) dan pemanggilan 4 RPC atomik.
- **Penanganan Error:** Route handler memetakan `ZodError` → `400`, `EvaluasiForbiddenError` → `403`, sesi tidak valid → `401`, dan error bisnis/RPC lainnya → `400` / `404` / `500` dengan pesan deskriptif.

---

## 7. Hasil Pengujian

| Jenis Pemeriksaan | Perintah / Sumber | Hasil Aktual |
|---|---|---|
| **Unit & Integration Test (UC-10 + PPh 21/Payroll)** | `node --import ./tests/test-loader.mjs --test tests/uc10-evaluasi.test.ts tests/pph21-payroll.test.ts` | **21/21 PASS** (7 test UC-10 + 14 test PPh 21 & Payroll, *in-memory*, 0 fail, 0 skipped). |
| **TypeScript Check** | `.\node_modules\.bin\tsc.cmd --noEmit` | **Lulus** (exit code 0, 0 error). |
| **ESLint (File Terkait UC-10 & Test)** | `.\node_modules\.bin\eslint.cmd lib/auth/authorize.ts modules/penggajian/evaluasi/ app/api/penggajian/evaluasi/ tests/uc10-evaluasi.test.ts tests/pph21-payroll.test.ts` | **Lulus** (exit code 0, 0 error, 0 warning). |
| **Live Read-Only Query PostgREST** | `sb.from('evaluasi_kinerja').select('*, karyawan!fk_evaluasi_karyawan(...)').limit(1)` | **Berhasil (`OK`)**, `ROWS: 0`. |
| **Verifikasi Migration 015 & 016 di Supabase** | Pemeriksaan *read-only* `service_role` & `anon` | `anon` ditolak (`42501 permission denied`), `service_role` hanya `SELECT` pada tabel, RLS aktif tanpa policy permisif tersisa, 4 RPC `SECURITY DEFINER` hanya dapat dieksekusi `service_role`. |

---

## 8. Status Implementasi dan UAT

- **Implementasi backend UC-10:** **Selesai**.
- **Migration 015 dan 016:** **Sudah dijalankan dan terverifikasi di Supabase**.
- **Pengujian otomatis & check statis:** **Lulus seluruhnya**.
- **Status UAT:** **Belum selesai / Menunggu UAT** — pengisian `karyawan.id_atasan` untuk 17 karyawan masih menunggu keputusan resmi struktur organisasi, sehingga uji alur *live* pembuatan, pengembalian, dan validasi evaluasi di Supabase belum dapat dijalankan.
- **Integrasi Payroll:** Payroll **belum** menggunakan gate `status = 'Validated_HR'`; pengaktifan gate tersebut tetap ditunda sebagai tahap terpisah setelah pemetaan `id_atasan` dan UAT UC-10 selesai.
