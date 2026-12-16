import assert from "node:assert/strict";
import test from "node:test";
import {
  summarizePayrollJournalRows,
  summarizePayrollRows,
} from "../modules/penggajian/reports/summary";
import {
  assertAuthorized,
  REVENUE_DUTIES,
} from "../src/server/revenue/core-bridge/auth.bridge.js";

test("finance cross-cycle reads do not require a cycle assignment", () => {
  const financeActor = {
    active: true,
    role: "FINANCE_STAFF",
    cycles: [],
    duties: [],
  };

  assert.doesNotThrow(() =>
    assertAuthorized(financeActor, {
      duty: REVENUE_DUTIES.CYCLE_READ,
      financeReadOnly: true,
    }),
  );
  assert.throws(() =>
    assertAuthorized(financeActor, {
      duty: REVENUE_DUTIES.CYCLE_READ,
    }),
  );
  assert.throws(() =>
    assertAuthorized(financeActor, {
      duty: REVENUE_DUTIES.CUSTOMER_INVOICES_WRITE,
      financeReadOnly: true,
    }),
  );
});

test("payroll summaries aggregate by period without returning employee records", () => {
  const summaries = summarizePayrollRows([
    {
      bulan_periode: 11,
      tahun_periode: 2026,
      gaji_pokok: 5_000_000,
      upah_lembur: 200_000,
      total_tunjangan: 300_000,
      total_potongan: 100_000,
      gaji_bersih: 5_400_000,
    },
    {
      bulan_periode: 11,
      tahun_periode: 2026,
      gaji_pokok: 4_000_000,
      upah_lembur: 0,
      total_tunjangan: 200_000,
      total_potongan: 50_000,
      gaji_bersih: 4_150_000,
    },
  ]);

  assert.deepEqual(summaries, [
    {
      bulan_periode: 11,
      tahun_periode: 2026,
      total_karyawan: 2,
      total_gaji_kotor: 9_700_000,
      total_potongan: 150_000,
      total_gaji_bersih: 9_550_000,
    },
  ]);
  assert.equal("id_karyawan" in summaries[0], false);
});

test("payroll journal summaries combine employee lines by period and posting status", () => {
  const summaries = summarizePayrollJournalRows([
    {
      debit: 5_000_000,
      kredit: 0,
      status_posting: "Posted",
      penggajian: { bulan_periode: 11, tahun_periode: 2026 },
    },
    {
      debit: 0,
      kredit: 5_000_000,
      status_posting: "Posted",
      penggajian: { bulan_periode: 11, tahun_periode: 2026 },
    },
  ]);

  assert.deepEqual(summaries, [
    {
      id_jurnal: "ringkasan-2026-11:Posted",
      periode: "2026-11",
      debit: 5_000_000,
      kredit: 5_000_000,
      status_posting: "Posted",
    },
  ]);
  assert.equal("id_penggajian" in summaries[0], false);
  assert.equal("karyawan" in summaries[0], false);
});

test("payroll report summaries reject unsafe monetary totals", () => {
  assert.throws(
    () =>
      summarizePayrollRows([
        {
          bulan_periode: 11,
          tahun_periode: 2026,
          gaji_pokok: Number.MAX_SAFE_INTEGER,
          upah_lembur: 1,
          total_tunjangan: 0,
          total_potongan: 0,
          gaji_bersih: 0,
        },
      ]),
    /batas aman/,
  );
});
