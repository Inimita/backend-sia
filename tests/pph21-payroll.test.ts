// Set dummy Supabase env vars BEFORE importing modules that initialize supabaseAdmin
process.env.NEXT_PUBLIC_SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL || "https://mock-test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "mock-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || "mock-service-role-key";

import test, { describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mock } from "node:test";
import { NextRequest } from "next/server";

import {
  getKategoriTER,
  getPTKPTahunan,
  hitungBiayaJabatan,
  bulatkanPKP,
  hitungPPh21Pasal17,
  isJenisPotonganPPh21,
} from "@/modules/perpajakan/pph21/pph21.utils";
import {
  hitungPPh21Bulanan,
  hitungPPh21MasaTerakhir,
  createPembayaranPPh21,
  lunasiPembayaranPPh21,
  getLaporanPPh21,
} from "@/modules/perpajakan/pph21/pph21.service";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { hitungKomponenBPJS } from "@/modules/penggajian/bpjs/bpjs.service";
import { generateDraftPenggajianSchema } from "@/modules/penggajian/payroll/payroll.schema";
import * as payrollService from "@/modules/penggajian/payroll/payroll.service";
import { GET as getPayrollRoute, POST as postPayrollRoute } from "@/app/api/penggajian/payroll/route";
import { POST as generatePayrollRoute } from "@/app/api/penggajian/payroll/generate/route";
import { PATCH as approvePayrollRoute } from "@/app/api/penggajian/payroll/[id]/approve/route";
import {
  GET as getPembayaranPPh21Route,
  POST as postPembayaranPPh21Route,
} from "@/app/api/perpajakan/pph21/pembayaran/route";
import { PATCH as patchPembayaranPPh21Route } from "@/app/api/perpajakan/pph21/pembayaran/[id]/route";
import { GET as getLaporanPPh21Route } from "@/app/api/perpajakan/pph21/laporan/route";

interface MockTunjanganItem {
  id_tunjangan?: number;
  id_penggajian?: number;
  jenis: string;
  jumlah: number;
}

interface MockPotonganItem {
  id_potongan?: number;
  id_penggajian?: number;
  jenis: string;
  keterangan?: string | null;
  jumlah: number;
}

interface MockPenggajianRow {
  id_penggajian: number;
  id_karyawan: number;
  id_evaluasi?: number | null;
  bulan_periode: number;
  tahun_periode: number;
  gaji_pokok: number;
  total_tunjangan: number;
  upah_lembur: number;
  total_potongan: number;
  gaji_kotor: number;
  gaji_bersih: number;
  status: string;
  karyawan?: {
    id_karyawan: number;
    nama_karyawan?: string;
    status_ptkp: string | null;
    tanggal_masuk?: string | null;
  };
}

interface MockAtomicRpcArgs {
  p_total_potongan: number;
  p_gaji_bersih: number;
  p_potongan: MockPotonganItem[];
}

interface MockQueryBuilder {
  select: () => MockQueryBuilder;
  insert: (payload: unknown) => MockQueryBuilder;
  update: (payload: unknown) => MockQueryBuilder;
  delete: () => MockQueryBuilder;
  eq: (col: string, val: unknown) => MockQueryBuilder;
  neq: (col: string, val: unknown) => MockQueryBuilder;
  lt: (col: string, val: unknown) => MockQueryBuilder;
  lte: (col: string, val: unknown) => MockQueryBuilder;
  gte: (col: string, val: unknown) => MockQueryBuilder;
  in: (col: string, val: unknown) => MockQueryBuilder;
  or: (expr: string) => MockQueryBuilder;
  order: () => MockQueryBuilder;
  limit: () => MockQueryBuilder;
  maybeSingle: () => Promise<{ data: unknown; error: unknown; count?: number }>;
  single: () => Promise<{ data: unknown; error: unknown; count?: number }>;
  then: (
    resolve: (val: unknown) => void,
    reject: (err: unknown) => void
  ) => Promise<void>;
}

// Helper builder untuk mock query Supabase in-memory
function createMockQuery(resolver: (state: { op: string; payload?: unknown; filters: Array<[string, string, unknown]> }) => Promise<{ data: unknown; error: unknown; count?: number }>) {
  const state: { op: string; payload?: unknown; filters: Array<[string, string, unknown]> } = {
    op: "select",
    filters: [],
  };

  const builder: MockQueryBuilder = {
    select() {
      if (state.op !== "insert" && state.op !== "update" && state.op !== "delete") {
        state.op = "select";
      }
      return builder;
    },
    insert(payload: unknown) {
      state.op = "insert";
      state.payload = payload;
      return builder;
    },
    update(payload: unknown) {
      state.op = "update";
      state.payload = payload;
      return builder;
    },
    delete() {
      state.op = "delete";
      return builder;
    },
    eq(col: string, val: unknown) {
      state.filters.push(["eq", col, val]);
      return builder;
    },
    neq(col: string, val: unknown) {
      state.filters.push(["neq", col, val]);
      return builder;
    },
    lt(col: string, val: unknown) {
      state.filters.push(["lt", col, val]);
      return builder;
    },
    lte(col: string, val: unknown) {
      state.filters.push(["lte", col, val]);
      return builder;
    },
    gte(col: string, val: unknown) {
      state.filters.push(["gte", col, val]);
      return builder;
    },
    in(col: string, val: unknown) {
      state.filters.push(["in", col, val]);
      return builder;
    },
    or(expr: string) {
      state.filters.push(["or", "", expr]);
      return builder;
    },
    order() {
      return builder;
    },
    limit() {
      return builder;
    },
    maybeSingle() {
      return resolver(state);
    },
    single() {
      return resolver(state);
    },
    then(resolve: (val: unknown) => void, reject: (err: unknown) => void) {
      return resolver(state).then(resolve, reject);
    },
  };

  return builder;
}

describe("Audit & Implementasi PPh 21 SIA UltraJaya (Terisolasi / In-Memory)", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  // 1. Kategori TER A, B, dan C
  test("1. Pemetaan PTKP ke Kategori TER A, B, dan C sesuai PP 58/2023", () => {
    assert.equal(getKategoriTER("TK/0"), "A");
    assert.equal(getKategoriTER("tk/1 "), "A");
    assert.equal(getKategoriTER("K/0"), "A");

    assert.equal(getKategoriTER("TK/2"), "B");
    assert.equal(getKategoriTER("TK/3"), "B");
    assert.equal(getKategoriTER("K/1"), "B");
    assert.equal(getKategoriTER("K/2"), "B");

    assert.equal(getKategoriTER("K/3"), "C");
  });

  // 2. Batas minimum dan maksimum tarif TER
  test("2. Lookup batas minimum, maksimum, dan batas akhir NULL pada tarif TER", async () => {
    const sampleTiers = [
      { id_detail_ter: 1, kategori_ter: "A", batas_bruto_min: 0, batas_bruto_max: 5_400_000, persentase_tarif: 0 },
      { id_detail_ter: 2, kategori_ter: "A", batas_bruto_min: 5_400_001, batas_bruto_max: 5_650_000, persentase_tarif: 0.25 },
      { id_detail_ter: 44, kategori_ter: "A", batas_bruto_min: 1_400_000_001, batas_bruto_max: null, persentase_tarif: 34 },
    ];

    const stubLookup = async (kategori: "A" | "B" | "C", bruto: number) => {
      const match = sampleTiers.find(
        (t) =>
          t.kategori_ter === kategori &&
          bruto >= t.batas_bruto_min &&
          (t.batas_bruto_max === null || bruto <= t.batas_bruto_max)
      );
      if (!match) throw new Error("Not found");
      return {
        id_detail_ter: match.id_detail_ter,
        kategori_ter: match.kategori_ter as "A" | "B" | "C",
        persentase_ter: match.persentase_tarif,
      };
    };

    const minRes = await hitungPPh21Bulanan({
      statusPTKP: "TK/0",
      penghasilanBruto: 5_400_000,
      tanggalPerhitungan: "2026-01-01",
      lookupTarifFn: stubLookup,
    });
    assert.equal(minRes.persentase_ter, 0);
    assert.equal(minRes.jumlah_pajak, 0);

    const nextRes = await hitungPPh21Bulanan({
      statusPTKP: "TK/0",
      penghasilanBruto: 5_400_001,
      tanggalPerhitungan: "2026-01-01",
      lookupTarifFn: stubLookup,
    });
    assert.equal(nextRes.persentase_ter, 0.25);
    assert.equal(nextRes.jumlah_pajak, Math.round((5_400_001 * 0.25) / 100));

    const maxNullRes = await hitungPPh21Bulanan({
      statusPTKP: "TK/0",
      penghasilanBruto: 2_000_000_000,
      tanggalPerhitungan: "2026-01-01",
      lookupTarifFn: stubLookup,
    });
    assert.equal(maxNullRes.id_detail_ter, 44);
    assert.equal(maxNullRes.persentase_ter, 34);
  });

  // 3. PTKP kosong atau tidak valid
  test("3. Penolakan PTKP kosong, NULL, atau tidak valid", async () => {
    assert.throws(() => getKategoriTER(null), /belum diisi/i);
    assert.throws(() => getKategoriTER(""), /belum diisi/i);
    assert.throws(() => getKategoriTER("TK/9"), /tidak valid/i);
    assert.throws(() => getPTKPTahunan("K/4"), /tidak valid/i);

    await assert.rejects(
      () =>
        hitungPPh21Bulanan({
          statusPTKP: null,
          penghasilanBruto: 6_000_000,
          tanggalPerhitungan: "2026-11-01",
        }),
      /belum diisi/i
    );
  });

  // 4. Perhitungan PPh 21 bulanan
  test("4. Perhitungan PPh 21 bulanan TER + pembulatan konsisten", async () => {
    const hasil = await hitungPPh21Bulanan({
      statusPTKP: "TK/0",
      penghasilanBruto: 6_000_000,
      tanggalPerhitungan: "2026-11-01",
      lookupTarifFn: async () => ({
        id_detail_ter: 4,
        kategori_ter: "A",
        persentase_ter: 0.75,
      }),
    });

    assert.equal(hasil.metode, "TER_BULANAN");
    assert.equal(hasil.kategori_ter, "A");
    assert.equal(hasil.jumlah_pajak, 45_000);
  });

  // 5 & 6. Perhitungan masa pajak terakhir & kredit pajak dari bulan sebelumnya
  test("5 & 6. Rekonsiliasi masa pajak terakhir Pasal 17 + kredit pajak Jan-Nov", () => {
    // Contoh: TK/0 (PTKP 54jt), bruto setahun 120jt (10jt/bln), 12 bulan kerja.
    // Biaya jabatan = min(5% * 120jt = 6jt, 6jt) = 6jt.
    // Neto = 120jt - 6jt = 114jt. PKP = 114jt - 54jt = 60jt.
    // PPh Pasal 17 = 5% * 60jt = 3.000.000.
    // Misal Jan-Nov sudah dipotong 2.200.000 -> Kurang potong Desember = 800.000.
    const kurangPotong = hitungPPh21MasaTerakhir({
      statusPTKP: "TK/0",
      penghasilanBrutoSetahun: 120_000_000,
      jumlahBulanKerja: 12,
      pph21DipotongSebelumnya: 2_200_000,
    });

    assert.equal(kurangPotong.biaya_jabatan, 6_000_000);
    assert.equal(kurangPotong.pkp_setahun, 60_000_000);
    assert.equal(kurangPotong.pph21_terutang_setahun, 3_000_000);
    assert.equal(kurangPotong.jumlah_pajak, 800_000);
    assert.equal(kurangPotong.status_rekonsiliasi, "KURANG_POTONG");

    // Jika Jan-Nov sudah dipotong 3.500.000 -> Lebih potong = -500.000
    const lebihPotong = hitungPPh21MasaTerakhir({
      statusPTKP: "TK/0",
      penghasilanBrutoSetahun: 120_000_000,
      jumlahBulanKerja: 12,
      pph21DipotongSebelumnya: 3_500_000,
    });
    assert.equal(lebihPotong.jumlah_pajak, -500_000);
    assert.equal(lebihPotong.status_rekonsiliasi, "LEBIH_POTONG");

    // Pembulatan PKP ke bawah ribuan penuh & lapisan 15%
    assert.equal(bulatkanPKP(65_500_999), 65_500_000);
    assert.equal(hitungPPh21Pasal17(65_500_999), 60_000_000 * 0.05 + 5_500_000 * 0.15);
  });

  // 7. Karyawan berhenti di tengah tahun
  test("7. Karyawan berhenti di tengah tahun (plafon biaya jabatan proporsional & kredit pajak)", () => {
    // Berhenti di bulan Mei (5 bulan kerja), bruto 5 bulan = 60.000.000, TK/0 (PTKP 54jt)
    // Plafon biaya jabatan = 5 * 500.000 = 2.500.000 (5% * 60jt = 3jt -> capped 2.5jt)
    // Neto = 57.500.000, PKP = 3.500.000, PPh 17 = 5% * 3.5jt = 175.000
    assert.equal(hitungBiayaJabatan(60_000_000, 5), 2_500_000);
    const resign = hitungPPh21MasaTerakhir({
      statusPTKP: "TK/0",
      penghasilanBrutoSetahun: 60_000_000,
      jumlahBulanKerja: 5,
      pph21DipotongSebelumnya: 200_000,
    });
    assert.equal(resign.biaya_jabatan, 2_500_000);
    assert.equal(resign.pph21_terutang_setahun, 175_000);
    assert.equal(resign.jumlah_pajak, -25_000);
    assert.equal(resign.status_rekonsiliasi, "LEBIH_POTONG");
  });

  // 8. Perubahan komponen payroll dan perhitungan ulang pajak
  test("8. Perubahan gaji pokok / tunjangan pada Draft_HRD memicu perhitungan ulang PPh 21", async () => {
    const dbState: {
      penggajian: MockPenggajianRow;
      tunjangan: MockTunjanganItem[];
      potongan: MockPotonganItem[];
    } = {
      penggajian: {
        id_penggajian: 999,
        id_karyawan: 99,
        id_evaluasi: 10,
        bulan_periode: 11,
        tahun_periode: 2026,
        gaji_pokok: 6_000_000,
        total_tunjangan: 0,
        upah_lembur: 0,
        total_potongan: 45_000,
        gaji_kotor: 6_000_000,
        gaji_bersih: 5_955_000,
        status: "Draft_HRD",
        karyawan: {
          id_karyawan: 99,
          nama_karyawan: "Test User",
          status_ptkp: "TK/0",
          tanggal_masuk: "2025-01-01",
        },
      },
      tunjangan: [],
      potongan: [
        { id_potongan: 1, id_penggajian: 999, jenis: "PPh Pasal 21", jumlah: 45_000 },
      ],
    };

    mock.method(supabaseAdmin, "from", (table: string) => {
      return createMockQuery(async (q) => {
        if (table === "penggajian") {
          if (q.op === "select") {
            return {
              data: {
                ...dbState.penggajian,
                tunjangan: [...dbState.tunjangan],
                potongan: [...dbState.potongan],
              },
              error: null,
            };
          }
          if (q.op === "update") {
            Object.assign(dbState.penggajian, q.payload);
            return { data: dbState.penggajian, error: null };
          }
        }
        if (table === "detail_tarif_ter") {
          const brutoFilter = q.filters.find((f) => f[0] === "lte" && f[1] === "batas_bruto_min");
          const bruto = Number(brutoFilter?.[2] ?? 0);
          const pct = bruto >= 8_000_000 ? 1.5 : 0.75;
          return {
            data: { id_detail_ter: 10, kategori_ter: "A", persentase_tarif: pct },
            error: null,
          };
        }
        if (table === "potongan") {
          if (q.op === "delete") {
            const ids = (q.filters.find((f) => f[0] === "in")?.[2] as number[]) ?? [];
            dbState.potongan = dbState.potongan.filter(
              (p) => !ids.includes(p.id_potongan ?? -1)
            );
            return { data: null, error: null };
          }
          if (q.op === "insert") {
            const items = (q.payload as MockPotonganItem[]) ?? [];
            for (const it of items) {
              dbState.potongan.push({ id_potongan: Date.now(), ...it });
            }
            return { data: items, error: null };
          }
        }
        if (table === "tunjangan" && q.op === "insert") {
          const items = (q.payload as MockTunjanganItem[]) ?? [];
          for (const it of items) {
            dbState.tunjangan.push({ id_tunjangan: Date.now(), ...it });
          }
          return { data: items, error: null };
        }
        return { data: null, error: null };
      });
    });

    const updated = await payrollService.updatePenggajian(999, {
      gaji_pokok: 8_000_000,
    });

    // Bruto 8.000.000 * 1.5% = 120.000
    assert.equal(updated.gaji_kotor, 8_000_000);
    assert.equal(updated.total_potongan, 120_000);
    assert.equal(updated.gaji_bersih, 7_880_000);
    const pphItem = (updated.potongan as MockPotonganItem[]).find(
      (p) => p.jenis === "PPh Pasal 21"
    );
    assert.equal(pphItem?.jumlah, 120_000);
  });

  // 9. Pencegahan input pajak manual
  test("9. Pencegahan input PPh 21 manual pada createPenggajian dan addPotongan (termasuk alias)", async () => {
    assert.equal(isJenisPotonganPPh21("PPh Pasal 21"), true);
    assert.equal(isJenisPotonganPPh21("pph 21"), true);
    assert.equal(isJenisPotonganPPh21("PPh21"), true);
    assert.equal(isJenisPotonganPPh21("BPJS"), false);

    await assert.rejects(
      () =>
        payrollService.createPenggajian({
          id_karyawan: 99,
          bulan_periode: 11,
          tahun_periode: 2026,
          gaji_pokok: 6_000_000,
          potongan: [{ jenis: "PPh 21", jumlah: 1 }],
        }),
      /tidak dapat dimasukkan secara manual/i
    );

    mock.method(supabaseAdmin, "from", () =>
      createMockQuery(async () => ({
        data: { id_penggajian: 999, status: "Draft_HRD" },
        error: null,
      }))
    );

    await assert.rejects(
      () =>
        payrollService.addPotongan(999, {
          jenis: "PPh21",
          jumlah: 5000,
        }),
      /tidak dapat ditambahkan manual/i
    );
  });

  // 10. Pencegahan payroll ganda
  test("10. Pencegahan payroll ganda untuk karyawan dan periode yang sama", async () => {
    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async () => {
        if (table === "penggajian") {
          return { data: { id_penggajian: 555 }, error: null };
        }
        return { data: null, error: null };
      })
    );

    await assert.rejects(
      () =>
        payrollService.generateDraftPenggajian({
          id_karyawan: 99,
          bulan_periode: 11,
          tahun_periode: 2026,
        }),
      /sudah ada/i
    );
  });

  // 11. Kegagalan transaksi database (kompensasi rollback jika RPC belum tersedia)
  test("11. Kegagalan insert detail memicu rollback agar tidak ada data setengah tersimpan", async () => {
    let deletedParentId: number | null = null;

    mock.method(supabaseAdmin, "rpc", async () => ({
      data: null,
      error: { code: "PGRST202", message: "function create_penggajian_atomic not found" },
    }));

    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async (q) => {
        if (table === "penggajian" && q.op === "select") {
          return { data: null, error: null };
        }
        if (table === "karyawan") {
          return {
            data: { id_karyawan: 99, status_ptkp: "TK/0", tanggal_masuk: "2025-01-01" },
            error: null,
          };
        }
        if (table === "detail_tarif_ter") {
          return {
            data: { id_detail_ter: 4, kategori_ter: "A", persentase_tarif: 0.75 },
            error: null,
          };
        }
        if (table === "penggajian" && q.op === "insert") {
          return { data: { id_penggajian: 888 }, error: null };
        }
        if (table === "potongan" && q.op === "insert") {
          return { data: null, error: new Error("Simulasi gagal insert potongan") };
        }
        if (table === "penggajian" && q.op === "delete") {
          deletedParentId = Number(q.filters.find((f) => f[1] === "id_penggajian")?.[2]);
          return { data: { id_penggajian: deletedParentId }, error: null };
        }
        return { data: null, error: null };
      })
    );

    await assert.rejects(
      () =>
        payrollService.createPenggajian({
          id_karyawan: 99,
          bulan_periode: 11,
          tahun_periode: 2026,
          gaji_pokok: 6_000_000,
        }),
      /Simulasi gagal insert potongan/i
    );

    assert.equal(deletedParentId, 888);
  });

  // 12. Authorization API (menolak request tanpa sesi / tanpa izin)
  test("12. Authorization API penggajian menolak request tanpa sesi login (401)", async () => {
    const reqGet = new NextRequest("http://localhost/api/penggajian/payroll");
    const resGet = await getPayrollRoute(reqGet);
    assert.equal(resGet.status, 401);

    const reqPost = new NextRequest("http://localhost/api/penggajian/payroll", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const resPost = await postPayrollRoute(reqPost);
    assert.equal(resPost.status, 401);

    const reqGen = new NextRequest("http://localhost/api/penggajian/payroll/generate", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const resGen = await generatePayrollRoute(reqGen);
    assert.equal(resGen.status, 401);

    const reqApp = new NextRequest("http://localhost/api/penggajian/payroll/1/approve", {
      method: "PATCH",
    });
    const resApp = await approvePayrollRoute(reqApp, {
      params: Promise.resolve({ id: "1" }),
    });
    assert.equal(resApp.status, 401);
  });

  // 13. Integrasi end-to-end generateDraftPenggajian (TER bulanan + UC-07 + UC-10 + RPC atomik)
  test("13. Integrasi generateDraftPenggajian (Jan-Nov TER) memanggil RPC create_penggajian_atomic", async () => {
    const rpcCalls: Array<{ fn: string; args: MockAtomicRpcArgs }> = [];

    mock.method(supabaseAdmin, "rpc", async (fn: string, args: MockAtomicRpcArgs) => {
      rpcCalls.push({ fn, args });
      return { data: 1001, error: null };
    });

    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async (q) => {
        if (table === "penggajian" && q.op === "select") {
          const byId = q.filters.find((f) => f[1] === "id_penggajian");
          if (byId) {
            return {
              data: {
                id_penggajian: 1001,
                id_karyawan: 99,
                bulan_periode: 11,
                tahun_periode: 2026,
                gaji_pokok: 6_000_000,
                total_tunjangan: 0,
                upah_lembur: 0,
                total_potongan: 45_000,
                gaji_kotor: 6_000_000,
                gaji_bersih: 5_955_000,
                status: "Draft_HRD",
                potongan: [{ jenis: "PPh Pasal 21", jumlah: 45_000 }],
              },
              error: null,
            };
          }
          return { data: null, error: null };
        }
        if (table === "karyawan") {
          return {
            data: {
              id_karyawan: 99,
              nama_karyawan: "Simulasi",
              status_ptkp: "TK/0",
              gaji_pokok: 6_000_000,
              tunjangan_jabatan: 0,
              tanggal_masuk: "2025-01-01",
            },
            error: null,
          };
        }
        if (table === "absensi") return { count: 0, data: null, error: null };
        if (table === "evaluasi_kinerja") return { data: { id_evaluasi: 77, skor_kinerja: 90 }, error: null };
        if (table === "lembur") return { data: [], error: null };
        if (table === "detail_tarif_ter") {
          return { data: { id_detail_ter: 4, kategori_ter: "A", persentase_tarif: 0.75 }, error: null };
        }
        return { data: null, error: null };
      })
    );

    const res = await payrollService.generateDraftPenggajian({
      id_karyawan: 99,
      bulan_periode: 11,
      tahun_periode: 2026,
    });

    assert.equal(rpcCalls[0]?.fn, "create_penggajian_atomic");
    assert.equal(rpcCalls[0]?.args.p_total_potongan, 45_000);
    assert.equal(res.gaji_bersih, 5_955_000);
  });

  // 14. Integrasi end-to-end generateDraftPenggajian masa pajak terakhir (Desember / resign)
  test("14. Integrasi generateDraftPenggajian Desember melakukan rekonsiliasi Pasal 17 dengan kredit pajak Jan-Nov", async () => {
    const rpcArgsList: MockAtomicRpcArgs[] = [];

    mock.method(supabaseAdmin, "rpc", async (_fn: string, args: MockAtomicRpcArgs) => {
      rpcArgsList.push(args);
      return { data: 1002, error: null };
    });

    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async (q) => {
        if (table === "penggajian" && q.op === "select") {
          const byId = q.filters.find((f) => f[1] === "id_penggajian");
          if (byId) {
            const latestArgs = rpcArgsList[0];
            return {
              data: {
                id_penggajian: 1002,
                id_karyawan: 99,
                bulan_periode: 12,
                tahun_periode: 2026,
                gaji_kotor: 10_000_000,
                total_potongan: latestArgs?.p_total_potongan,
                gaji_bersih: latestArgs?.p_gaji_bersih,
                potongan: latestArgs?.p_potongan,
              },
              error: null,
            };
          }
          const ltBulan = q.filters.find((f) => f[0] === "lt" && f[1] === "bulan_periode");
          if (ltBulan) {
            // Simulasi 11 bulan sebelumnya: total bruto = 110.000.000, PPh 21 dipotong = 2.200.000
            return {
              data: [
                {
                  id_penggajian: 901,
                  bulan_periode: 11,
                  gaji_kotor: 110_000_000,
                  tunjangan: [],
                  potongan: [{ jenis: "PPh Pasal 21", jumlah: 2_200_000 }],
                },
              ],
              error: null,
            };
          }
          return { data: null, error: null };
        }
        if (table === "karyawan") {
          return {
            data: {
              id_karyawan: 99,
              status_ptkp: "TK/0",
              gaji_pokok: 10_000_000,
              tunjangan_jabatan: 0,
              tanggal_masuk: "2024-01-01",
            },
            error: null,
          };
        }
        if (table === "absensi") return { count: 0, data: null, error: null };
        if (table === "evaluasi_kinerja") return { data: { id_evaluasi: 78, skor_kinerja: 92 }, error: null };
        if (table === "lembur") return { data: [], error: null };
        return { data: null, error: null };
      })
    );

    const res = await payrollService.generateDraftPenggajian({
      id_karyawan: 99,
      bulan_periode: 12,
      tahun_periode: 2026,
    });

    // Bruto setahun = 110jt + 10jt = 120jt -> biaya jabatan 6jt, PTKP 54jt -> PKP 60jt -> PPh 3.000.000
    // Kredit Jan-Nov = 2.200.000 -> Kurang potong Desember = 800.000
    assert.equal(rpcArgsList[0]?.p_total_potongan, 800_000);
    assert.equal(res.gaji_bersih, 9_200_000);
  });

  // 15. Integrasi addTunjangan memicu recalculation PPh 21
  test("15. Integrasi addTunjangan pada Draft_HRD memicu recalculation PPh 21", async () => {
    const state: {
      penggajian: MockPenggajianRow;
      tunjangan: MockTunjanganItem[];
      potongan: MockPotonganItem[];
    } = {
      penggajian: {
        id_penggajian: 1003,
        id_karyawan: 99,
        bulan_periode: 11,
        tahun_periode: 2026,
        gaji_pokok: 6_000_000,
        total_tunjangan: 0,
        upah_lembur: 0,
        total_potongan: 45_000,
        gaji_kotor: 6_000_000,
        gaji_bersih: 5_955_000,
        status: "Draft_HRD",
        karyawan: { id_karyawan: 99, status_ptkp: "TK/0", tanggal_masuk: "2025-01-01" },
      },
      tunjangan: [],
      potongan: [{ id_potongan: 1, id_penggajian: 1003, jenis: "PPh Pasal 21", jumlah: 45_000 }],
    };

    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async (q) => {
        if (table === "penggajian") {
          if (q.op === "select") {
            return {
              data: { ...state.penggajian, tunjangan: [...state.tunjangan], potongan: [...state.potongan] },
              error: null,
            };
          }
          if (q.op === "update") {
            Object.assign(state.penggajian, q.payload);
            return { data: state.penggajian, error: null };
          }
        }
        if (table === "tunjangan" && q.op === "insert") {
          for (const it of (q.payload as MockTunjanganItem[]) ?? []) {
            state.tunjangan.push({ id_tunjangan: Date.now(), ...it });
          }
          return { data: q.payload, error: null };
        }
        if (table === "potongan") {
          if (q.op === "delete") {
            const ids = (q.filters.find((f) => f[0] === "in")?.[2] as number[]) ?? [];
            state.potongan = state.potongan.filter(
              (p) => !ids.includes(p.id_potongan ?? -1)
            );
            return { data: null, error: null };
          }
          if (q.op === "insert") {
            for (const it of (q.payload as MockPotonganItem[]) ?? []) {
              state.potongan.push({ id_potongan: Date.now(), ...it });
            }
            return { data: q.payload, error: null };
          }
        }
        if (table === "detail_tarif_ter") {
          const bruto = Number(q.filters.find((f) => f[0] === "lte" && f[1] === "batas_bruto_min")?.[2] ?? 0);
          const pct = bruto >= 8_000_000 ? 1.5 : 0.75;
          return { data: { id_detail_ter: 10, kategori_ter: "A", persentase_tarif: pct }, error: null };
        }
        return { data: null, error: null };
      })
    );

    const updated = await payrollService.addTunjangan(1003, {
      jenis: "Tunjangan Makan",
      jumlah: 2_000_000,
    });

    assert.equal(updated.gaji_kotor, 8_000_000);
    assert.equal(updated.total_potongan, 120_000);
    assert.equal(updated.gaji_bersih, 7_880_000);
  });

  // 16. generateDraftPenggajian menolak PTKP kosong tanpa menghasilkan pajak 0 diam-diam
  test("16. generateDraftPenggajian melempar error jelas jika status_ptkp karyawan NULL", async () => {
    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async () => {
        if (table === "penggajian") return { data: null, error: null };
        if (table === "karyawan") {
          return {
            data: { id_karyawan: 18, nama_karyawan: "Serana", status_ptkp: null, gaji_pokok: 10_000_000 },
            error: null,
          };
        }
        if (table === "absensi") return { count: 0, data: null, error: null };
        if (table === "evaluasi_kinerja") return { data: { id_evaluasi: 80 }, error: null };
        if (table === "lembur") return { data: [], error: null };
        return { data: null, error: null };
      })
    );

    await assert.rejects(
      () =>
        payrollService.generateDraftPenggajian({
          id_karyawan: 18,
          bulan_periode: 11,
          tahun_periode: 2026,
        }),
      /Status PTKP karyawan belum diisi/i
    );
  });

  // 17. generateDraftPenggajian melempar error jelas jika tarif TER tidak ditemukan
  test("17. generateDraftPenggajian melempar error jelas jika tarif TER tidak ditemukan di DB", async () => {
    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async () => {
        if (table === "penggajian") return { data: null, error: null };
        if (table === "karyawan") {
          return {
            data: { id_karyawan: 99, status_ptkp: "TK/0", gaji_pokok: 6_000_000 },
            error: null,
          };
        }
        if (table === "absensi") return { count: 0, data: null, error: null };
        if (table === "evaluasi_kinerja") return { data: { id_evaluasi: 81 }, error: null };
        if (table === "lembur") return { data: [], error: null };
        if (table === "detail_tarif_ter") return { data: null, error: null };
        return { data: null, error: null };
      })
    );

    await assert.rejects(
      () =>
        payrollService.generateDraftPenggajian({
          id_karyawan: 99,
          bulan_periode: 11,
          tahun_periode: 2026,
        }),
      /Tarif TER kategori A.*tidak ditemukan/i
    );
  });

  // 18. Draft dibuat ulang & diupdate berkali-kali tidak menimbulkan pemotongan PPh 21 ganda
  test("18. Hapus Draft lalu generate ulang & update berulang tidak menyebabkan pemotongan PPh 21 ganda", async () => {
    const store: {
      penggajian: MockPenggajianRow | null;
      tunjangan: MockTunjanganItem[];
      potongan: MockPotonganItem[];
    } = {
      penggajian: {
        id_penggajian: 1004,
        id_karyawan: 99,
        bulan_periode: 11,
        tahun_periode: 2026,
        gaji_pokok: 6_000_000,
        total_tunjangan: 0,
        upah_lembur: 0,
        total_potongan: 45_000,
        gaji_kotor: 6_000_000,
        gaji_bersih: 5_955_000,
        status: "Draft_HRD",
        karyawan: { id_karyawan: 99, status_ptkp: "TK/0", tanggal_masuk: "2025-01-01" },
      },
      tunjangan: [],
      potongan: [{ id_potongan: 1, id_penggajian: 1004, jenis: "PPh Pasal 21", jumlah: 45_000 }],
    };

    mock.method(supabaseAdmin, "rpc", async (_fn: string, args: MockAtomicRpcArgs) => {
      store.penggajian = {
        id_penggajian: 1005,
        id_karyawan: 99,
        bulan_periode: 11,
        tahun_periode: 2026,
        gaji_pokok: 6_000_000,
        total_tunjangan: 0,
        upah_lembur: 0,
        total_potongan: args.p_total_potongan,
        gaji_kotor: 6_000_000,
        gaji_bersih: args.p_gaji_bersih,
        status: "Draft_HRD",
        karyawan: { id_karyawan: 99, status_ptkp: "TK/0", tanggal_masuk: "2025-01-01" },
      };
      store.potongan = args.p_potongan.map((p, idx) => ({ id_potongan: idx + 10, ...p }));
      return { data: 1005, error: null };
    });

    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async (q) => {
        if (table === "penggajian") {
          if (q.op === "select") {
            return {
              data: store.penggajian
                ? { ...store.penggajian, tunjangan: [...store.tunjangan], potongan: [...store.potongan] }
                : null,
              error: null,
            };
          }
          if (q.op === "delete") {
            store.penggajian = null;
            return { data: { id_penggajian: 1004 }, error: null };
          }
          if (q.op === "update" && store.penggajian) {
            Object.assign(store.penggajian, q.payload);
            return { data: store.penggajian, error: null };
          }
        }
        if (table === "karyawan") {
          return {
            data: { id_karyawan: 99, status_ptkp: "TK/0", gaji_pokok: 6_000_000, tanggal_masuk: "2025-01-01" },
            error: null,
          };
        }
        if (table === "absensi") return { count: 0, data: null, error: null };
        if (table === "evaluasi_kinerja") return { data: { id_evaluasi: 82 }, error: null };
        if (table === "lembur") return { data: [], error: null };
        if (table === "detail_tarif_ter") {
          const bruto = Number(q.filters.find((f) => f[0] === "lte" && f[1] === "batas_bruto_min")?.[2] ?? 0);
          return { data: { id_detail_ter: 4, kategori_ter: "A", persentase_tarif: bruto >= 8_000_000 ? 1.5 : 0.75 }, error: null };
        }
        if (table === "tunjangan" && q.op === "delete") {
          store.tunjangan = [];
          return { data: null, error: null };
        }
        if (table === "potongan") {
          if (q.op === "delete") {
            const ids = (q.filters.find((f) => f[0] === "in")?.[2] as number[]) ?? [];
            if (ids.length > 0) {
              store.potongan = store.potongan.filter((p) => !ids.includes(p.id_potongan ?? -1));
            } else {
              store.potongan = [];
            }
            return { data: null, error: null };
          }
          if (q.op === "insert") {
            for (const it of (q.payload as MockPotonganItem[]) ?? []) {
              store.potongan.push({ id_potongan: Date.now(), ...it });
            }
            return { data: q.payload, error: null };
          }
        }
        return { data: null, error: null };
      })
    );

    // 1. Hapus draft lama & generate ulang
    await payrollService.deletePenggajian(1004);
    const regenerated = await payrollService.generateDraftPenggajian({
      id_karyawan: 99,
      bulan_periode: 11,
      tahun_periode: 2026,
    });
    assert.equal(regenerated.potongan.filter((p: MockPotonganItem) => p.jenis === "PPh Pasal 21").length, 1);

    // 2. Update gaji pokok dua kali berturut-turut -> tetap hanya 1 item PPh Pasal 21
    await payrollService.updatePenggajian(1005, { gaji_pokok: 8_000_000 });
    const finalRes = await payrollService.updatePenggajian(1005, { gaji_pokok: 8_000_000 });
    const pphItems = (finalRes.potongan as MockPotonganItem[]).filter((p) => p.jenis === "PPh Pasal 21");
    assert.equal(pphItems.length, 1);
    assert.equal(pphItems[0]?.jumlah, 120_000);
    assert.equal(finalRes.total_potongan, 120_000);
  });

  // 19. PMK 168/2023 Pasal 15 ayat (3): empat kondisi masuk/berhenti tengah tahun
  test("19. PMK 168/2023 Pasal 15 ayat (3): 4 kondisi masuk/berhenti tengah tahun (disetahunkan vs tidak)", () => {
    // Kasus A: Pegawai mulai bekerja Juli, sudah subjek pajak dalam negeri sejak awal tahun (SUBJEK_PAJAK_PENUH)
    // Bruto 6 bulan = 90.000.000, Biaya Jabatan = min(4.500.000, 6 * 500.000) = 3.000.000
    // Neto = 87.000.000, PTKP TK/0 = 54.000.000, PKP = 33.000.000 -> PPh 5% = 1.650.000 (TIDAK disetahunkan)
    const wniMasukTengahTahun = hitungPPh21MasaTerakhir({
      statusPTKP: "TK/0",
      penghasilanBrutoSetahun: 90_000_000,
      jumlahBulanKerja: 6,
      kondisiKewajibanSubjektif: "SUBJEK_PAJAK_PENUH",
      pph21DipotongSebelumnya: 1_200_000,
    });
    assert.equal(wniMasukTengahTahun.metode_bagian_tahun, "AKTUAL_BAGIAN_TAHUN");
    assert.equal(wniMasukTengahTahun.biaya_jabatan, 3_000_000);
    assert.equal(wniMasukTengahTahun.penghasilan_neto_disetahunkan, 87_000_000);
    assert.equal(wniMasukTengahTahun.pkp_setahun, 33_000_000);
    assert.equal(wniMasukTengahTahun.pph21_terutang_setahun, 1_650_000);
    assert.equal(wniMasukTengahTahun.jumlah_pajak, 450_000);

    // Kasus B: Kewajiban pajak subjektif baru dimulai Juli (MULAI_SETELAH_JANUARI, 6 bulan kerja)
    // Neto 6 bulan = 87.000.000 -> disetahunkan = 87.000.000 * 12 / 6 = 174.000.000
    // PKP disetahunkan = 174.000.000 - 54.000.000 = 120.000.000
    // PPh disetahunkan = (60.000.000 * 5%) + (60.000.000 * 15%) = 12.000.000
    // PPh terutang bagian tahun = 12.000.000 * 6 / 12 = 6.000.000
    const kewajibanBaru = hitungPPh21MasaTerakhir({
      statusPTKP: "TK/0",
      penghasilanBrutoSetahun: 90_000_000,
      jumlahBulanKerja: 6,
      kondisiKewajibanSubjektif: "MULAI_SETELAH_JANUARI",
      pph21DipotongSebelumnya: 4_000_000,
    });
    assert.equal(kewajibanBaru.metode_bagian_tahun, "DISESUAIKAN_SETAHUN");
    assert.equal(kewajibanBaru.penghasilan_neto_disetahunkan, 174_000_000);
    assert.equal(kewajibanBaru.pkp_setahun, 120_000_000);
    assert.equal(kewajibanBaru.pph21_terutang_setahun, 6_000_000);
    assert.equal(kewajibanBaru.jumlah_pajak, 2_000_000);

    // Kasus C: Pegawai berhenti bekerja September (9 bulan kerja), tetap subjek pajak dalam negeri (SUBJEK_PAJAK_PENUH)
    // Bruto 9 bulan = 135.000.000, Biaya Jabatan = min(6.750.000, 9 * 500.000) = 4.500.000
    // Neto = 130.500.000, PTKP TK/0 = 54.000.000, PKP = 76.500.000 (TIDAK disetahunkan)
    // PPh terutang = (60.000.000 * 5%) + (16.500.000 * 15%) = 3.000.000 + 2.475.000 = 5.475.000
    const wniBerhenti = hitungPPh21MasaTerakhir({
      statusPTKP: "TK/0",
      penghasilanBrutoSetahun: 135_000_000,
      jumlahBulanKerja: 9,
      kondisiKewajibanSubjektif: "SUBJEK_PAJAK_PENUH",
      pph21DipotongSebelumnya: 5_000_000,
    });
    assert.equal(wniBerhenti.metode_bagian_tahun, "AKTUAL_BAGIAN_TAHUN");
    assert.equal(wniBerhenti.penghasilan_neto_disetahunkan, 130_500_000);
    assert.equal(wniBerhenti.pkp_setahun, 76_500_000);
    assert.equal(wniBerhenti.pph21_terutang_setahun, 5_475_000);
    assert.equal(wniBerhenti.jumlah_pajak, 475_000);

    // Kasus D: Kewajiban pajak subjektif berakhir sebelum Desember (meninggal/tinggalkan Indonesia Juni, 6 bulan kerja)
    // Bruto 6 bulan = 90.000.000, Biaya Jabatan = 3.000.000, Neto = 87.000.000
    // Disetahunkan = 174.000.000, PKP = 120.000.000, PPh disetahunkan = 12.000.000
    // Prorata 6/12 = 6.000.000, kredit 4.500.000 -> Kurang potong = 1.500.000
    const kewajibanBerakhir = hitungPPh21MasaTerakhir({
      statusPTKP: "TK/0",
      penghasilanBrutoSetahun: 90_000_000,
      jumlahBulanKerja: 6,
      kondisiKewajibanSubjektif: "BERAKHIR_SEBELUM_DESEMBER",
      pph21DipotongSebelumnya: 4_500_000,
    });
    assert.equal(kewajibanBerakhir.metode_bagian_tahun, "DISESUAIKAN_SETAHUN");
    assert.equal(kewajibanBerakhir.penghasilan_neto_disetahunkan, 174_000_000);
    assert.equal(kewajibanBerakhir.pkp_setahun, 120_000_000);
    assert.equal(kewajibanBerakhir.pph21_terutang_setahun, 6_000_000);
    assert.equal(kewajibanBerakhir.jumlah_pajak, 1_500_000);
  });

  // 20. Pegawai berhenti sebelum Desember via generateDraftPenggajian menghasilkan pengembalian lebih potong
  test("20. Pegawai berhenti sebelum Desember memicu rekonsiliasi dan pengembalian lebih potong", async () => {
    let createdDraft: Record<string, unknown> | null = null;

    mock.method(supabaseAdmin, "rpc", async (_fn: string, params: Record<string, unknown>) => {
      createdDraft = {
        id_penggajian: 1006,
        id_karyawan: params.p_id_karyawan,
        bulan_periode: params.p_bulan_periode,
        tahun_periode: params.p_tahun_periode,
        gaji_pokok: params.p_gaji_pokok,
        total_tunjangan: params.p_total_tunjangan,
        upah_lembur: params.p_upah_lembur,
        total_potongan: params.p_total_potongan,
        gaji_kotor: params.p_gaji_kotor,
        gaji_bersih: params.p_gaji_bersih,
        status: "Draft_HRD",
        tunjangan: params.p_tunjangan,
        potongan: params.p_potongan,
      };
      return { data: createdDraft, error: null };
    });

    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async (q) => {
        if (table === "penggajian") {
          if (q.filters.some((f) => f[0] === "eq" && f[1] === "id_penggajian")) {
            return { data: createdDraft, error: null };
          }
          const isSingle = q.filters.some((f) => f[0] === "eq" && f[1] === "bulan_periode");
          if (isSingle) return { data: null, error: null };
          // Jan-Sep: 9 bulan * 6.000.000 = 54.000.000 bruto, TER dipotong 9 * 100.000 = 900.000
          return {
            data: Array.from({ length: 9 }, (_, i) => ({
              bulan_periode: i + 1,
              gaji_pokok: 6_000_000,
              total_tunjangan: 0,
              upah_lembur: 0,
              gaji_kotor: 6_000_000,
              potongan: [{ jenis: "PPh Pasal 21", jumlah: 100_000 }],
            })),
            error: null,
          };
        }
        if (table === "karyawan") {
          return {
            data: {
              id_karyawan: 99,
              status_ptkp: "TK/0",
              gaji_pokok: 6_000_000,
              tanggal_masuk: "2024-01-01",
              tanggal_keluar: "2026-10-31",
            },
            error: null,
          };
        }
        if (table === "absensi") return { count: 0, data: null, error: null };
        if (table === "evaluasi_kinerja") return { data: { id_evaluasi: 83 }, error: null };
        if (table === "lembur") return { data: [], error: null };
        return { data: null, error: null };
      })
    );

    // Total bruto Jan-Okt (10 bulan) = 60.000.000, Biaya Jabatan = 3.000.000, Neto = 57.000.000
    // PTKP TK/0 = 54.000.000, PKP = 3.000.000, PPh terutang = 150.000
    // Kredit sebelumnya = 900.000 -> Lebih potong = 750.000
    const res = await payrollService.generateDraftPenggajian({
      id_karyawan: 99,
      bulan_periode: 10,
      tahun_periode: 2026,
    });

    const refundItem = (res.tunjangan as Array<{ jenis: string; jumlah: number }>).find(
      (t) => t.jenis === "Pengembalian Lebih Potong PPh 21"
    );
    assert.equal(refundItem?.jumlah, 750_000);
    assert.equal(res.total_potongan, 0);
    assert.equal(res.gaji_bersih, 6_750_000);
  });

  // 21. Desember dengan bonus/tunjangan tidak teratur dan iuran pensiun/JHT/JP (tanpa zakat)
  test("21. Desember dengan bonus tidak teratur dan pengurang iuran pensiun/JHT/JP", () => {
    // Bruto setahun (termasuk bonus 20.000.000) = 140.000.000
    // Biaya jabatan = min(7.000.000, 6.000.000) = 6.000.000
    // Iuran pensiun/JHT/JP = 3.600.000
    // Neto = 140.000.000 - 6.000.000 - 3.600.000 = 130.400.000
    // PTKP TK/0 = 54.000.000 -> PKP = 76.400.000
    // PPh Pasal 17 = (60.000.000 * 5%) + (16.400.000 * 15%) = 3.000.000 + 2.460.000 = 5.460.000
    const desBonus = hitungPPh21MasaTerakhir({
      statusPTKP: "TK/0",
      penghasilanBrutoSetahun: 140_000_000,
      iuranPensiunSetahun: 3_600_000,
      jumlahBulanKerja: 12,
      pph21DipotongSebelumnya: 2_500_000,
    });

    assert.equal(desBonus.penghasilan_neto_setahun, 130_400_000);
    assert.equal(desBonus.pkp_setahun, 76_400_000);
    assert.equal(desBonus.pph21_terutang_setahun, 5_460_000);
    assert.equal(desBonus.jumlah_pajak, 2_960_000);
    assert.equal(desBonus.status_rekonsiliasi, "KURANG_POTONG");
  });

  // 22. Integrasi BPJS otomatis ke generateDraftPenggajian (batas upah, premi perusahaan, potongan karyawan, akumulasi JHT/JP)
  test("22. Integrasi BPJS otomatis dengan PPh 21 Desember (batas upah & akumulasi JHT/JP tahunan)", async () => {
    let capturedPPhBruto = 0;
    let createdDraft: Record<string, unknown> | null = null;

    mock.method(supabaseAdmin, "rpc", async (_fn: string, params: Record<string, unknown>) => {
      createdDraft = {
        id_penggajian: 1007,
        id_karyawan: params.p_id_karyawan,
        bulan_periode: params.p_bulan_periode,
        tahun_periode: params.p_tahun_periode,
        gaji_pokok: params.p_gaji_pokok,
        total_tunjangan: params.p_total_tunjangan,
        upah_lembur: params.p_upah_lembur,
        total_potongan: params.p_total_potongan,
        gaji_kotor: params.p_gaji_kotor,
        gaji_bersih: params.p_gaji_bersih,
        status: "Draft_HRD",
        tunjangan: params.p_tunjangan,
        potongan: params.p_potongan,
      };
      return { data: createdDraft, error: null };
    });

    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async (q) => {
        if (table === "penggajian") {
          if (q.filters.some((f) => f[0] === "eq" && f[1] === "id_penggajian")) {
            return { data: createdDraft, error: null };
          }
          const isSingle = q.filters.some((f) => f[0] === "eq" && f[1] === "bulan_periode");
          if (isSingle) return { data: null, error: null };
          // Jan-Nov: gaji_kotor 15.000.000/bln (165.000.000) + Premi BPJS Objek PPh21 561.000/bln (6.171.000)
          // JHT 300.000 + JP 110.863 per bulan (total 410.863 * 11 = 4.519.493), PPh dipotong = 800.000/bln (8.800.000)
          return {
            data: Array.from({ length: 11 }, (_, i) => ({
              bulan_periode: i + 1,
              gaji_kotor: 15_000_000,
              tunjangan: [],
              potongan: [
                {
                  jenis: "PPh Pasal 21",
                  keterangan: "Metode: TER Bulanan | Premi BPJS Objek PPh21: Rp561000",
                  jumlah: 800_000,
                },
                { jenis: "JHT Karyawan", jumlah: 300_000 },
                { jenis: "JP Karyawan", jumlah: 110_863 },
                { jenis: "BPJS Kesehatan Karyawan", jumlah: 120_000 },
              ],
            })),
            error: null,
          };
        }
        if (table === "karyawan") {
          return {
            data: {
              id_karyawan: 99,
              status_ptkp: "TK/0",
              gaji_pokok: 15_000_000,
              no_bpjs: "0001234567890",
              tanggal_masuk: "2024-01-01",
            },
            error: null,
          };
        }
        if (table === "absensi") return { count: 0, data: null, error: null };
        if (table === "evaluasi_kinerja") return { data: { id_evaluasi: 84 }, error: null };
        if (table === "lembur") return { data: [], error: null };
        return { data: null, error: null };
      })
    );

    // Desember 2026: upah = 15.000.000
    // BPJS Kesehatan (cap 12.000.000): Perush 4% = 480.000, Karyawan 1% = 120.000 (non-pengurang pajak)
    // JHT (full 15.000.000): Perush 3.7% = 555.000 (non-objek), Karyawan 2% = 300.000 (pengurang pajak)
    // JP (cap 11.086.300): Perush 2% = 221.726 (non-objek), Karyawan 1% = 110.863 (pengurang pajak)
    // JKK Kelompok I (0.24% x 15.000.000) = 36.000, JKM (0.30% x 15.000.000) = 45.000
    // Premi Objek PPh21 Des = 480.000 + 36.000 + 45.000 = 561.000
    // Total Bruto Setahun = 12 * (15.000.000 + 561.000) = 186.732.000
    // Biaya Jabatan = 6.000.000, JHT+JP Setahun = 12 * 410.863 = 4.930.356
    // Neto = 186.732.000 - 6.000.000 - 4.930.356 = 175.801.644
    // PTKP TK/0 = 54.000.000 -> PKP = 121.801.000
    // PPh Pasal 17 = 60.000.000*5% (3.000.000) + 61.801.000*15% (9.270.150) = 12.270.150
    // Kredit sebelumnya = 8.800.000 -> PPh Des = 3.470.150
    const res = await payrollService.generateDraftPenggajian({
      id_karyawan: 99,
      bulan_periode: 12,
      tahun_periode: 2026,
    });

    const potonganList = res.potongan as MockPotonganItem[];
    const pphItem = potonganList.find((p) => p.jenis === "PPh Pasal 21");
    if (pphItem?.keterangan) {
      const m = /Bruto Setahun: Rp(\d+)/.exec(pphItem.keterangan);
      capturedPPhBruto = Number(m?.[1] ?? 0);
    }

    assert.equal(capturedPPhBruto, 186_732_000);
    assert.equal(pphItem?.jumlah, 3_470_150);
    assert.equal(potonganList.find((p) => p.jenis === "BPJS Kesehatan Karyawan")?.jumlah, 120_000);
    assert.equal(potonganList.find((p) => p.jenis === "JHT Karyawan")?.jumlah, 300_000);
    assert.equal(potonganList.find((p) => p.jenis === "JP Karyawan")?.jumlah, 110_863);
    // gaji_kotor tunai tetap 15.000.000 (premi perusahaan tidak menambah gaji tunai / take-home pay)
    assert.equal(res.gaji_kotor, 15_000_000);
    // total_potongan = 3.470.150 + 120.000 + 300.000 + 110.863 = 4.001.013
    assert.equal(res.total_potongan, 4_001_013);
    assert.equal(res.gaji_bersih, 10_998_987);
  });

  // 23. Validasi kondisi kewajiban subjektif terhadap data induk & periode (tidak bisa memaksa annualisasi sembarangan)
  test("23. Validasi kondisi kewajiban subjektif menolak input yang bertentangan dengan data induk/periode", async () => {
    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async (q) => {
        if (table === "penggajian") {
          const isSingle = q.filters.some((f) => f[0] === "eq" && f[1] === "bulan_periode");
          if (isSingle) return { data: null, error: null };
          return { data: [], error: null };
        }
        if (table === "karyawan") {
          return {
            data: {
              id_karyawan: 99,
              status_ptkp: "TK/0",
              gaji_pokok: 10_000_000,
              tanggal_masuk: "2024-01-01",
            },
            error: null,
          };
        }
        if (table === "absensi") return { count: 0, data: null, error: null };
        if (table === "evaluasi_kinerja") return { data: { id_evaluasi: 85 }, error: null };
        if (table === "lembur") return { data: [], error: null };
        return { data: null, error: null };
      })
    );

    // Karyawan masuk 2024-01-01 tidak boleh diklaim MULAI_SETELAH_JANUARI pada Desember 2026
    await assert.rejects(
      () =>
        payrollService.generateDraftPenggajian({
          id_karyawan: 99,
          bulan_periode: 12,
          tahun_periode: 2026,
          kondisi_kewajiban_subjektif: "MULAI_SETELAH_JANUARI",
        }),
      /MULAI_SETELAH_JANUARI hanya berlaku/i
    );

    // Bulan Desember tidak boleh diklaim BERAKHIR_SEBELUM_DESEMBER
    await assert.rejects(
      () =>
        payrollService.generateDraftPenggajian({
          id_karyawan: 99,
          bulan_periode: 12,
          tahun_periode: 2026,
          kondisi_kewajiban_subjektif: "BERAKHIR_SEBELUM_DESEMBER",
        }),
      /BERAKHIR_SEBELUM_DESEMBER hanya berlaku/i
    );
  });

  // 24. Unit test BPJS: batas upah JP (2025 vs Mar 2026), kelompok risiko JKK, dan validasi input tidak sah
  test("24. Perhitungan komponen BPJS: batas upah JP, kelompok risiko JKK, dan validasi input", () => {
    // Periode Feb 2026 (masih batas atas JP 10.547.400) vs Mar 2026 (11.086.300)
    const feb2026 = hitungKomponenBPJS({
      upahDasar: 15_000_000,
      tahunPeriode: 2026,
      bulanPeriode: 2,
      kelompokRisikoJKK: "III", // 0,89%
    });
    assert.equal(feb2026.dasar_upah.batas_atas_jp, 10_547_400);
    assert.equal(feb2026.perusahaan.jp, 210_948);
    assert.equal(feb2026.karyawan.jp, 105_474);
    assert.equal(feb2026.perusahaan.jkk, 133_500); // 0.89% * 15.000.000
    assert.equal(feb2026.perusahaan.jkm, 45_000); // 0.30% * 15.000.000

    const mar2026 = hitungKomponenBPJS({
      upahDasar: 15_000_000,
      tahunPeriode: 2026,
      bulanPeriode: 3,
      kelompokRisikoJKK: "I", // 0,24%
    });
    assert.equal(mar2026.dasar_upah.batas_atas_jp, 11_086_300);
    assert.equal(mar2026.perusahaan.jp, 221_726);
    assert.equal(mar2026.karyawan.jp, 110_863);
    assert.equal(mar2026.perusahaan.bpjs_kesehatan, 480_000);
    assert.equal(mar2026.karyawan.bpjs_kesehatan, 120_000);

    // Validasi input tidak sah
    assert.throws(
      () =>
        hitungKomponenBPJS({
          upahDasar: -1,
          tahunPeriode: 2026,
          bulanPeriode: 3,
        }),
      /Upah dasar/i
    );
    assert.throws(
      () =>
        generateDraftPenggajianSchema.parse({
          id_karyawan: 99,
          bulan_periode: 11,
          tahun_periode: 2026,
          kelompok_risiko_jkk: "VI",
        })
    );
  });

  // 25. Recalculation draft memperbarui komponen BPJS & PPh 21 tanpa double counting
  test("25. Recalculation draft (updatePenggajian) memperbarui BPJS & PPh 21 tanpa duplikasi", async () => {
    const store = {
      penggajian: {
        id_penggajian: 1008,
        id_karyawan: 99,
        bulan_periode: 11,
        tahun_periode: 2026,
        gaji_pokok: 6_000_000,
        total_tunjangan: 0,
        upah_lembur: 0,
        total_potongan: 0,
        gaji_kotor: 6_000_000,
        gaji_bersih: 6_000_000,
        status: "Draft_HRD",
      },
      tunjangan: [] as Array<{ id_tunjangan: number; jenis: string; jumlah: number }>,
      potongan: [
        { id_potongan: 1, jenis: "PPh Pasal 21", jumlah: 45_000 },
        { id_potongan: 2, jenis: "BPJS Kesehatan Karyawan", jumlah: 60_000 },
        { id_potongan: 3, jenis: "JHT Karyawan", jumlah: 120_000 },
        { id_potongan: 4, jenis: "JP Karyawan", jumlah: 60_000 },
      ] as MockPotonganItem[],
    };

    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async (q) => {
        if (table === "penggajian") {
          if (q.op === "select") {
            return {
              data: {
                ...store.penggajian,
                tunjangan: [...store.tunjangan],
                potongan: [...store.potongan],
              },
              error: null,
            };
          }
          if (q.op === "update") {
            Object.assign(store.penggajian, q.payload);
            return { data: store.penggajian, error: null };
          }
        }
        if (table === "karyawan") {
          return {
            data: {
              id_karyawan: 99,
              status_ptkp: "TK/0",
              gaji_pokok: 6_000_000,
              no_bpjs: "0001234567890",
              tanggal_masuk: "2024-01-01",
            },
            error: null,
          };
        }
        if (table === "detail_tarif_ter") {
          return { data: { id_detail_ter: 4, kategori_ter: "A", persentase_tarif: 1.5 }, error: null };
        }
        if (table === "potongan") {
          if (q.op === "delete") {
            const ids = (q.filters.find((f) => f[0] === "in")?.[2] as number[]) ?? [];
            store.potongan = store.potongan.filter((p) => !ids.includes(p.id_potongan ?? -1));
            return { data: null, error: null };
          }
          if (q.op === "insert") {
            for (const it of (q.payload as MockPotonganItem[]) ?? []) {
              store.potongan.push({ id_potongan: Date.now() + Math.random(), ...it });
            }
            return { data: q.payload, error: null };
          }
        }
        return { data: null, error: null };
      })
    );

    // Naikkan gaji pokok ke 8.000.000
    // BPJS Kesehatan (1% x 8.000.000) = 80.000, JHT (2%) = 160.000, JP (1%) = 80.000 -> total BPJS karyawan = 320.000
    // Premi BPJS objek PPh21: Kesehatan 4% (320.000) + JKK 0.24% (19.200) + JKM 0.30% (24.000) = 363.200
    // Bruto PPh21 = 8.000.000 + 363.200 = 8.363.200 -> 1.5% = 125.448
    const updated = await payrollService.updatePenggajian(1008, { gaji_pokok: 8_000_000 });
    const potongan = updated.potongan as MockPotonganItem[];

    assert.equal(potongan.filter((p) => p.jenis === "BPJS Kesehatan Karyawan").length, 1);
    assert.equal(potongan.filter((p) => p.jenis === "JHT Karyawan").length, 1);
    assert.equal(potongan.filter((p) => p.jenis === "JP Karyawan").length, 1);
    assert.equal(potongan.filter((p) => p.jenis === "PPh Pasal 21").length, 1);
    assert.equal(potongan.find((p) => p.jenis === "BPJS Kesehatan Karyawan")?.jumlah, 80_000);
    assert.equal(potongan.find((p) => p.jenis === "JHT Karyawan")?.jumlah, 160_000);
    assert.equal(potongan.find((p) => p.jenis === "JP Karyawan")?.jumlah, 80_000);
    assert.equal(potongan.find((p) => p.jenis === "PPh Pasal 21")?.jumlah, 125_448);
    assert.equal(updated.total_potongan, 445_448);
    assert.equal(updated.gaji_bersih, 7_554_552);
  });

  // 26. Pembayaran / setoran PPh 21 bertahap via RPC atomik tanpa memutasi payroll
  test("26. Pencatatan & pelunasan pembayaran PPh 21 bertahap valid, cegah overpay, dan tidak memutasi payroll", async () => {
    let payrollMutated = false;
    const pembayaranStore: Array<Record<string, unknown>> = [];

    mock.method(
      supabaseAdmin,
      "rpc",
      async (fn: string, params: Record<string, unknown>) => {
        if (fn === "create_pembayaran_pph21_atomic") {
          const totalTerutang = 450_000;
          const sudahDisetor = pembayaranStore
            .filter((p) => p.status === "SUDAH_DIBAYAR")
            .reduce((sum, p) => sum + Number(p.nominal_pembayaran ?? 0), 0);
          const sisa = Math.max(0, totalTerutang - sudahDisetor);
          const nom = Number(params.p_nominal_pembayaran ?? 0);
          if (params.p_status === "SUDAH_DIBAYAR" && nom > sisa) {
            return { data: null, error: { message: `Nominal melebihi sisa (Rp${sisa})` } };
          }
          const row = {
            id_pembayaran_pajak: pembayaranStore.length + 1,
            bulan_periode: params.p_bulan_periode,
            tahun_periode: params.p_tahun_periode,
            total_pajak_terutang: totalTerutang,
            nominal_pembayaran: params.p_status === "SUDAH_DIBAYAR" ? nom : 0,
            tanggal_pembayaran: params.p_tanggal_pembayaran,
            nomor_referensi: params.p_nomor_referensi,
            status: params.p_status,
            catatan: params.p_catatan,
            created_by: params.p_created_by,
          };
          pembayaranStore.push(row);
          return { data: row, error: null };
        }
        if (fn === "lunasi_pembayaran_pph21_atomic") {
          const target = pembayaranStore.find(
            (r) => r.id_pembayaran_pajak === params.p_id_pembayaran_pajak
          );
          if (!target) return { data: null, error: { message: "Tidak ditemukan" } };
          Object.assign(target, {
            nominal_pembayaran: params.p_nominal_pembayaran,
            tanggal_pembayaran: params.p_tanggal_pembayaran,
            nomor_referensi: params.p_nomor_referensi ?? target.nomor_referensi,
            status: "SUDAH_DIBAYAR",
          });
          return { data: target, error: null };
        }
        return { data: null, error: { message: `Unexpected RPC: ${fn}` } };
      }
    );

    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async (q) => {
        if (table === "penggajian" || table === "potongan") {
          if (q.op !== "select") {
            payrollMutated = true;
          }
          return {
            data: [
              {
                id_penggajian: 5,
                id_karyawan: 1,
                bulan_periode: 11,
                tahun_periode: 2026,
                potongan: [{ jenis: "PPh Pasal 21", jumlah: 450_000 }],
              },
            ],
            error: null,
          };
        }
        if (table === "pembayaran_pph21") {
          const idFilter = q.filters.find((f) => f[0] === "eq" && f[1] === "id_pembayaran_pajak")?.[2];
          if (idFilter !== undefined) {
            return {
              data: pembayaranStore.find((r) => r.id_pembayaran_pajak === idFilter) ?? null,
              error: null,
            };
          }
          return { data: [...pembayaranStore], error: null };
        }
        return { data: null, error: null };
      })
    );

    // 1. Pembayaran tahap 1 (sebagian): Rp200.000 dari total Rp450.000
    const tahap1 = await createPembayaranPPh21({
      bulan_periode: 11,
      tahun_periode: 2026,
      nominal_pembayaran: 200_000,
      tanggal_pembayaran: "2026-12-05",
      nomor_referensi: "NTPN-202611-001",
    });
    assert.equal(tahap1.status, "SUDAH_DIBAYAR");
    assert.equal(tahap1.nominal_pembayaran, 200_000);

    // 2. Catat sisa tagihan BELUM_DIBAYAR lalu coba lunasi melebihi sisa (sisa = Rp250.000)
    const tagihanSisa = await createPembayaranPPh21({
      bulan_periode: 11,
      tahun_periode: 2026,
      nominal_pembayaran: 0,
      status: "BELUM_DIBAYAR",
      catatan: "Sisa PPh 21 Nov 2026",
    });
    assert.equal(tagihanSisa.status, "BELUM_DIBAYAR");

    await assert.rejects(
      () =>
        lunasiPembayaranPPh21(2, {
          nominal_pembayaran: 300_000,
          tanggal_pembayaran: "2026-12-10",
          nomor_referensi: "NTPN-OVER-001",
        }),
      /melebihi sisa PPh 21/i
    );

    // 3. Lunasi tahap 2 sesuai sisa tepat Rp250.000 -> total disetor = Rp450.000 (LUNAS)
    const tahap2 = await lunasiPembayaranPPh21(2, {
      nominal_pembayaran: 250_000,
      tanggal_pembayaran: "2026-12-10",
      nomor_referensi: "NTPN-202611-002",
    });
    assert.equal(tahap2.status, "SUDAH_DIBAYAR");
    assert.equal(tahap2.nominal_pembayaran, 250_000);

    // 4. Pembayaran ke-3 ditolak karena sisa sudah Rp0
    await assert.rejects(
      () =>
        createPembayaranPPh21({
          bulan_periode: 11,
          tahun_periode: 2026,
          nominal_pembayaran: 1_000,
          tanggal_pembayaran: "2026-12-11",
          nomor_referensi: "NTPN-202611-003",
        }),
      /melebihi sisa PPh 21/i
    );
    assert.equal(payrollMutated, false);
  });

  // 27. Laporan PPh 21 merekap total dipotong, sudah disetor, dan sisa belum disetor per periode
  test("27. Laporan PPh 21 merekap pajak dipotong, disetor, dan sisa per periode", async () => {
    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async () => {
        if (table === "penggajian") {
          return {
            data: [
              {
                id_penggajian: 11,
                id_karyawan: 1,
                bulan_periode: 11,
                tahun_periode: 2026,
                potongan: [{ jenis: "PPh Pasal 21", jumlah: 300_000 }],
              },
              {
                id_penggajian: 12,
                id_karyawan: 2,
                bulan_periode: 11,
                tahun_periode: 2026,
                potongan: [{ jenis: "PPh Pasal 21", jumlah: 200_000 }],
              },
              {
                id_penggajian: 13,
                id_karyawan: 1,
                bulan_periode: 12,
                tahun_periode: 2026,
                potongan: [{ jenis: "PPh Pasal 21", jumlah: 400_000 }],
              },
            ],
            error: null,
          };
        }
        if (table === "pembayaran_pph21") {
          return {
            data: [
              {
                id_pembayaran_pajak: 101,
                bulan_periode: 11,
                tahun_periode: 2026,
                total_pajak_terutang: 500_000,
                nominal_pembayaran: 500_000,
                tanggal_pembayaran: "2026-12-08",
                nomor_referensi: "NTPN-NOV-2026",
                status: "SUDAH_DIBAYAR",
                catatan: null,
                created_by: 9,
              },
              {
                id_pembayaran_pajak: 102,
                bulan_periode: 12,
                tahun_periode: 2026,
                total_pajak_terutang: 400_000,
                nominal_pembayaran: 0,
                tanggal_pembayaran: null,
                nomor_referensi: null,
                status: "BELUM_DIBAYAR",
                catatan: "Menunggu setor",
                created_by: 9,
              },
            ],
            error: null,
          };
        }
        return { data: null, error: null };
      })
    );

    const laporan = await getLaporanPPh21({ tahun_periode: 2026 });
    assert.equal(laporan.ringkasan.total_pph21_dipotong, 900_000);
    assert.equal(laporan.ringkasan.total_pph21_disetor, 500_000);
    assert.equal(laporan.ringkasan.sisa_belum_disetor, 400_000);

    const des = laporan.rekap_periode.find((r) => r.bulan_periode === 12);
    const nov = laporan.rekap_periode.find((r) => r.bulan_periode === 11);
    assert.equal(nov?.status_setoran, "LUNAS");
    assert.equal(nov?.sisa_belum_disetor, 0);
    assert.equal(nov?.jumlah_karyawan_terpotong, 2);
    assert.equal(des?.status_setoran, "BELUM_DISETOR");
    assert.equal(des?.sisa_belum_disetor, 400_000);
  });

  // 28. Authorization API Pembayaran & Laporan PPh 21 menolak request tanpa sesi login (401)
  test("28. Authorization API Pembayaran & Laporan PPh 21 menolak request tanpa sesi login (401)", async () => {
    const reqGetPay = new NextRequest("http://localhost/api/perpajakan/pph21/pembayaran");
    const reqPostPay = new NextRequest("http://localhost/api/perpajakan/pph21/pembayaran", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const reqPatchPay = new NextRequest("http://localhost/api/perpajakan/pph21/pembayaran/1", {
      method: "PATCH",
      body: JSON.stringify({}),
    });
    const reqLaporan = new NextRequest("http://localhost/api/perpajakan/pph21/laporan");

    const r1 = await getPembayaranPPh21Route(reqGetPay);
    const r2 = await postPembayaranPPh21Route(reqPostPay);
    const r3 = await patchPembayaranPPh21Route(reqPatchPay, {
      params: Promise.resolve({ id: "1" }),
    });
    const r4 = await getLaporanPPh21Route(reqLaporan);

    assert.equal(r1.status, 401);
    assert.equal(r2.status, 401);
    assert.equal(r3.status, 401);
    assert.equal(r4.status, 401);
  });
});
