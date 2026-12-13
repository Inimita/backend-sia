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
} from "@/modules/perpajakan/pph21/pph21.service";
import { supabaseAdmin } from "@/lib/supabase/admin";
import * as payrollService from "@/modules/penggajian/payroll/payroll.service";
import { GET as getPayrollRoute, POST as postPayrollRoute } from "@/app/api/penggajian/payroll/route";
import { POST as generatePayrollRoute } from "@/app/api/penggajian/payroll/generate/route";
import { PATCH as approvePayrollRoute } from "@/app/api/penggajian/payroll/[id]/approve/route";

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
});
