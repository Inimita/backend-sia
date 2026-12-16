import test, { describe, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mock } from "node:test";
import { NextRequest } from "next/server";

import { supabaseAdmin } from "@/lib/supabase/admin";
import * as evaluasiService from "@/modules/penggajian/evaluasi/evaluasi.service";
import {
  GET as getEvaluasiRoute,
  POST as postEvaluasiRoute,
} from "@/app/api/penggajian/evaluasi/route";
import {
  GET as getEvaluasiByIdRoute,
  PATCH as patchEvaluasiRoute,
  DELETE as deleteEvaluasiRoute,
} from "@/app/api/penggajian/evaluasi/[id]/route";
import { POST as submitEvaluasiRoute } from "@/app/api/penggajian/evaluasi/[id]/submit/route";
import { POST as returnEvaluasiRoute } from "@/app/api/penggajian/evaluasi/[id]/return/route";
import { POST as validateEvaluasiRoute } from "@/app/api/penggajian/evaluasi/[id]/validate/route";

interface MockQueryState {
  op: string;
  payload?: unknown;
  filters: Array<[string, string, unknown]>;
}

interface MockQueryBuilder {
  select: () => MockQueryBuilder;
  insert: (payload: unknown) => MockQueryBuilder;
  update: (payload: unknown) => MockQueryBuilder;
  delete: () => MockQueryBuilder;
  eq: (col: string, val: unknown) => MockQueryBuilder;
  limit: () => MockQueryBuilder;
  order: () => MockQueryBuilder;
  maybeSingle: () => Promise<{ data: unknown; error: unknown }>;
  single: () => Promise<{ data: unknown; error: unknown }>;
  then: (
    resolve: (val: unknown) => void,
    reject: (err: unknown) => void
  ) => Promise<void>;
}

function createMockQuery(
  resolver: (state: MockQueryState) => Promise<{ data: unknown; error: unknown }>
) {
  const state: MockQueryState = { op: "select", filters: [] };

  const builder: MockQueryBuilder = {
    select() {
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
    limit() {
      return builder;
    },
    order() {
      return builder;
    },
    maybeSingle() {
      return resolver(state);
    },
    single() {
      return resolver(state);
    },
    then(resolve, reject) {
      return resolver(state).then(resolve, reject);
    },
  };

  return builder;
}

describe("UC-10 Evaluasi Kinerja Workflow (Terisolasi / In-Memory)", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  test("1. Penilai bukan atasan langsung atau menilai diri sendiri ditolak (403 ForbiddenError)", async () => {
    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async () => {
        if (table === "karyawan") {
          return {
            data: {
              id_karyawan: 1,
              id_user: 3,
              nama_karyawan: "Budi Santoso",
              jabatan: "Staff Keuangan",
              id_atasan: 8,
            },
            error: null,
          };
        }
        return { data: null, error: null };
      })
    );

    // Menilai diri sendiri
    await assert.rejects(
      () =>
        evaluasiService.createEvaluasi(
          { id_user: 3, id_karyawan: 1 },
          { id_karyawan: 1, periode_evaluasi: "2026-11", skor_kinerja: 85 }
        ),
      evaluasiService.EvaluasiForbiddenError
    );

    // Bukan atasan langsung (id_atasan adalah 8, bukan 9)
    await assert.rejects(
      () =>
        evaluasiService.createEvaluasi(
          { id_user: 11, id_karyawan: 9 },
          { id_karyawan: 1, periode_evaluasi: "2026-11", skor_kinerja: 85 }
        ),
      evaluasiService.EvaluasiForbiddenError
    );
  });

  test("2. Format periode_evaluasi selain YYYY-MM ditolak oleh validasi schema", async () => {
    await assert.rejects(
      () =>
        evaluasiService.createEvaluasi(
          { id_user: 9, id_karyawan: 8 },
          { id_karyawan: 1, periode_evaluasi: "November 2026", skor_kinerja: 80 }
        ),
      /YYYY-MM/i
    );
  });

  test("3. Create, Update, & Submit oleh atasan langsung memanggil RPC atomik dengan identitas aktor terverifikasi", async () => {
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    let currentStatus = "Draft";
    let currentSkor: number | null = 88;

    mock.method(supabaseAdmin, "rpc", async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      if (fn === "transition_evaluasi_status_atomic" && args.p_aksi === "SUBMIT") {
        currentStatus = "Submitted";
      }
      if (fn === "update_evaluasi_atomic" && typeof args.p_skor_kinerja === "number") {
        currentSkor = args.p_skor_kinerja;
      }
      return { data: 501, error: null };
    });

    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async (q) => {
        if (table === "karyawan") {
          return {
            data: {
              id_karyawan: 1,
              id_user: 3,
              nama_karyawan: "Budi Santoso",
              jabatan: "Staff Keuangan",
              id_atasan: 8,
            },
            error: null,
          };
        }
        if (table === "evaluasi_kinerja") {
          const byId = q.filters.find((f) => f[1] === "id_evaluasi");
          if (byId) {
            return {
              data: {
                id_evaluasi: 501,
                id_karyawan: 1,
                id_penilai: 8,
                periode_evaluasi: "2026-11",
                skor_kinerja: currentSkor,
                keterangan_evaluasi: "Baik",
                status: currentStatus,
                karyawan: { id_karyawan: 1, id_atasan: 8 },
              },
              error: null,
            };
          }
          return { data: null, error: null };
        }
        return { data: null, error: null };
      })
    );

    const created = await evaluasiService.createEvaluasi(
      { id_user: 9, id_karyawan: 8 },
      { id_karyawan: 1, periode_evaluasi: "2026-11", skor_kinerja: 88 }
    );
    assert.equal(created?.id_evaluasi, 501);
    assert.equal(rpcCalls[0]?.fn, "create_evaluasi_atomic");
    assert.equal(rpcCalls[0]?.args.p_id_aktor_user, 9);
    assert.equal(rpcCalls[0]?.args.p_id_aktor_karyawan, 8);

    await evaluasiService.updateEvaluasi(
      501,
      { id_user: 9, id_karyawan: 8 },
      { skor_kinerja: 92, keterangan_evaluasi: null }
    );
    assert.equal(rpcCalls[1]?.fn, "update_evaluasi_atomic");
    assert.equal(rpcCalls[1]?.args.p_set_skor_kinerja, true);
    assert.equal(rpcCalls[1]?.args.p_skor_kinerja, 92);
    assert.equal(rpcCalls[1]?.args.p_set_keterangan_evaluasi, true);
    assert.equal(rpcCalls[1]?.args.p_keterangan_evaluasi, null);

    const submitted = await evaluasiService.submitEvaluasi(501, {
      id_user: 9,
      id_karyawan: 8,
    });
    assert.equal(submitted?.status, "Submitted");
    assert.equal(rpcCalls[2]?.fn, "transition_evaluasi_status_atomic");
    assert.equal(rpcCalls[2]?.args.p_aksi, "SUBMIT");
  });

  test("4. Atasan baru tidak dapat mengambil alih evaluasi lama (harus id_penilai asli dan id_atasan aktif)", async () => {
    mock.method(supabaseAdmin, "from", () =>
      createMockQuery(async () => ({
        data: {
          id_evaluasi: 501,
          id_karyawan: 1,
          id_penilai: 8, // penilai asli adalah 8
          status: "Draft",
          skor_kinerja: 85,
          karyawan: { id_karyawan: 1, id_atasan: 18 }, // atasan baru adalah 18
        },
        error: null,
      }))
    );

    // Atasan baru (18) mencoba ubah/submit evaluasi lama milik penilai asli (8)
    await assert.rejects(
      () =>
        evaluasiService.updateEvaluasi(
          501,
          { id_user: 15, id_karyawan: 18 },
          { skor_kinerja: 90 }
        ),
      evaluasiService.EvaluasiForbiddenError
    );

    await assert.rejects(
      () => evaluasiService.submitEvaluasi(501, { id_user: 15, id_karyawan: 18 }),
      evaluasiService.EvaluasiForbiddenError
    );
  });

  test("5. HR return wajib catatan, validate mengubah ke Validated_HR, dan Validated_HR terkunci", async () => {
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    let currentStatus = "Submitted";

    mock.method(supabaseAdmin, "rpc", async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      if (args.p_aksi === "RETURN") currentStatus = "Returned";
      if (args.p_aksi === "VALIDATE") currentStatus = "Validated_HR";
      return { data: 501, error: null };
    });

    mock.method(supabaseAdmin, "from", () =>
      createMockQuery(async () => ({
        data: {
          id_evaluasi: 501,
          id_karyawan: 1,
          id_penilai: 8,
          status: currentStatus,
          skor_kinerja: 90,
          karyawan: { id_karyawan: 1, id_atasan: 8 },
        },
        error: null,
      }))
    );

    // Return tanpa catatan ditolak Zod
    await assert.rejects(
      () =>
        evaluasiService.returnEvaluasi(
          501,
          { id_user: 7, id_karyawan: 10 },
          { catatan: "  " }
        ),
      /Catatan pengembalian wajib diisi/i
    );

    // Return valid
    const returned = await evaluasiService.returnEvaluasi(
      501,
      { id_user: 7, id_karyawan: 10 },
      { catatan: "Mohon lengkapi alasan skor kedisiplinan" }
    );
    assert.equal(returned?.status, "Returned");

    // Simulasi sudah di-submit ulang -> Validate HR
    currentStatus = "Submitted";
    const validated = await evaluasiService.validateEvaluasi(
      501,
      { id_user: 7, id_karyawan: 10 },
      {}
    );
    assert.equal(validated?.status, "Validated_HR");
    assert.equal(rpcCalls[1]?.args.p_aksi, "VALIDATE");

    // Validated_HR terkunci dari ubah, submit, return, dan hapus
    await assert.rejects(
      () =>
        evaluasiService.updateEvaluasi(
          501,
          { id_user: 9, id_karyawan: 8 },
          { skor_kinerja: 95 }
        ),
      /tidak dapat diubah/i
    );
    await assert.rejects(
      () => evaluasiService.deleteEvaluasi(501, { id_user: 9, id_karyawan: 8 }),
      /Draft/i
    );
  });

  test("6. GET scoping: HR validator melihat semua, atasan hanya melihat bawahan langsungnya", async () => {
    mock.method(supabaseAdmin, "from", () =>
      createMockQuery(async (q) => {
        if (q.filters.some((f) => f[1] === "id_evaluasi")) {
          return {
            data: {
              id_evaluasi: 501,
              id_karyawan: 1,
              karyawan: { id_karyawan: 1, id_atasan: 8 },
            },
            error: null,
          };
        }
        return {
          data: [
            { id_evaluasi: 501, karyawan: { id_karyawan: 1, id_atasan: 8 } },
            { id_evaluasi: 502, karyawan: { id_karyawan: 12, id_atasan: 9 } },
          ],
          error: null,
        };
      })
    );

    // HR melihat semua
    const hrList = await evaluasiService.getAllEvaluasiForActor(
      { id_user: 7, id_karyawan: 10 },
      true
    );
    assert.equal(hrList?.length, 2);

    // Atasan (8) hanya melihat bawahan (id_atasan = 8)
    const supList = await evaluasiService.getAllEvaluasiForActor(
      { id_user: 9, id_karyawan: 8 },
      false
    );
    assert.equal(supList?.length, 1);
    assert.equal(supList?.[0]?.id_evaluasi, 501);

    // Atasan lain (9) ditolak mengakses detail evaluasi 501 (bawahan 8)
    await assert.rejects(
      () =>
        evaluasiService.getEvaluasiByIdForActor(
          501,
          { id_user: 11, id_karyawan: 9 },
          false
        ),
      evaluasiService.EvaluasiForbiddenError
    );
  });

  test("7. Seluruh endpoint UC-10 menolak request tanpa sesi login (401)", async () => {
    const reqGet = new NextRequest("http://localhost/api/penggajian/evaluasi");
    assert.equal((await getEvaluasiRoute(reqGet)).status, 401);

    const reqPost = new NextRequest("http://localhost/api/penggajian/evaluasi", {
      method: "POST",
      body: JSON.stringify({}),
    });
    assert.equal((await postEvaluasiRoute(reqPost)).status, 401);

    const ctx = { params: Promise.resolve({ id: "1" }) };
    assert.equal(
      (await getEvaluasiByIdRoute(new NextRequest("http://localhost/api/penggajian/evaluasi/1"), ctx)).status,
      401
    );
    assert.equal(
      (await patchEvaluasiRoute(new NextRequest("http://localhost/api/penggajian/evaluasi/1", { method: "PATCH", body: "{}" }), ctx)).status,
      401
    );
    assert.equal(
      (await deleteEvaluasiRoute(new NextRequest("http://localhost/api/penggajian/evaluasi/1", { method: "DELETE" }), ctx)).status,
      401
    );
    assert.equal(
      (await submitEvaluasiRoute(new NextRequest("http://localhost/api/penggajian/evaluasi/1/submit", { method: "POST" }), ctx)).status,
      401
    );
    assert.equal(
      (await returnEvaluasiRoute(new NextRequest("http://localhost/api/penggajian/evaluasi/1/return", { method: "POST", body: "{}" }), ctx)).status,
      401
    );
    assert.equal(
      (await validateEvaluasiRoute(new NextRequest("http://localhost/api/penggajian/evaluasi/1/validate", { method: "POST", body: "{}" }), ctx)).status,
      401
    );
  });
});
