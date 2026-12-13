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

import { supabaseAdmin } from "@/lib/supabase/admin";
import { getSupabaseAdmin as getRevenueSupabaseAdmin } from "@/src/server/revenue/infra/supabase-admin.js";
import {
  hitungPPNKeluaranMinor,
  resolveTarifDanHitungPPNKeluaran,
  cancelPPNKeluaranForInvoice,
  recordPPNKeluaranRetur,
  getLaporanPPNKeluaran,
} from "@/modules/perpajakan/ppn/ppn.service";
import { findTarifPPNKeluaranAktif } from "@/modules/perpajakan/ppn/ppn.repository";
import { syncInvoiceToCoreTransaction } from "@/src/server/revenue/adapters/core-transaction.adapter.js";
import { GET as getLaporanPPNRoute } from "@/app/api/perpajakan/ppn-keluaran/laporan/route";
import { POST as cancelInvoiceRoute } from "@/app/api/revenue/invoices/[id]/cancel/route";
import { POST as postSalesReturnRoute } from "@/app/api/revenue/sales-returns/route";
import { POST as postCreditNoteRoute } from "@/app/api/revenue/credit-notes/route";
import {
  createSalesReturn,
  issueCreditNote,
  hitungProporsiPajakRetur,
} from "@/src/server/revenue/modules/credit-notes/credit-notes.service.js";

type MockResult = {
  data?: unknown;
  error?: unknown;
};

function createMockQuery(
  resolver: (state: {
    op: "select" | "insert" | "update" | "delete";
    payload?: unknown;
    filters: Array<[string, string, unknown]>;
  }) => Promise<MockResult>
) {
  const state: {
    op: "select" | "insert" | "update" | "delete";
    payload?: unknown;
    filters: Array<[string, string, unknown]>;
  } = { op: "select", filters: [] };

  const builder = {
    select: () => builder,
    insert: (p: unknown) => {
      state.op = "insert";
      state.payload = p;
      return builder;
    },
    update: (p: unknown) => {
      state.op = "update";
      state.payload = p;
      return builder;
    },
    delete: () => {
      state.op = "delete";
      return builder;
    },
    eq: (col: unknown, val: unknown) => {
      state.filters.push(["eq", String(col), val]);
      return builder;
    },
    neq: (col: unknown, val: unknown) => {
      state.filters.push(["neq", String(col), val]);
      return builder;
    },
    gte: (col: unknown, val: unknown) => {
      state.filters.push(["gte", String(col), val]);
      return builder;
    },
    lte: (col: unknown, val: unknown) => {
      state.filters.push(["lte", String(col), val]);
      return builder;
    },
    or: (expr: unknown) => {
      state.filters.push(["or", String(expr), expr]);
      return builder;
    },
    order: () => builder,
    limit: () => builder,
    maybeSingle: () => resolver(state),
    single: () => resolver(state),
    then: (
      onfulfilled?: ((value: MockResult) => unknown) | null,
      onrejected?: ((reason: unknown) => unknown) | null
    ) => resolver(state).then(onfulfilled, onrejected),
  };

  return builder;
}

describe("PPN Keluaran & Integrasi Cycle Pendapatan (Terisolasi)", () => {
  const prevSyncMode = process.env.REVENUE_CORE_SYNC_MODE;
  const prevUseStubs = process.env.REVENUE_USE_CORE_STUBS;

  afterEach(() => {
    mock.restoreAll();
    if (prevSyncMode === undefined) {
      delete process.env.REVENUE_CORE_SYNC_MODE;
    } else {
      process.env.REVENUE_CORE_SYNC_MODE = prevSyncMode;
    }
    if (prevUseStubs === undefined) {
      delete process.env.REVENUE_USE_CORE_STUBS;
    } else {
      process.env.REVENUE_USE_CORE_STUBS = prevUseStubs;
    }
  });

  test("1. Perhitungan DPP Nilai Lain (11/12) dan PPN 12% setelah diskon konsisten", () => {
    // Subtotal Rp75.000.000 - Diskon Rp7.500.000 = DPP Komersial Rp67.500.000 (6.750.000.000 minor)
    // DPP Nilai Lain = 11/12 x 67.500.000 = Rp61.875.000 (6.187.500.000 minor)
    // PPN 12% = 12% x 61.875.000 = Rp7.425.000 (742.500.000 minor)
    // Total Invoice = 67.500.000 + 7.425.000 = Rp74.925.000 (7.492.500.000 minor)
    const hasil = hitungPPNKeluaranMinor({
      dppKomersialMinor: 6_750_000_000,
      tarifBps: 1200,
      pembilang: BigInt(11),
      penyebut: BigInt(12),
    });

    assert.equal(hasil.dppKomersialMinor, 6_750_000_000);
    assert.equal(hasil.dppNilaiLainMinor, 6_187_500_000);
    assert.equal(hasil.taxAmountMinor, 742_500_000);
    assert.equal(hasil.grandTotalMinor, 7_492_500_000);
  });

  test("2. Lookup tarif aktif berdasarkan tanggal invoice dari master tarif_pajak", async () => {
    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async () => {
        if (table === "jenis_pajak") {
          return {
            data: { id_jenis_pajak: 1, kode_pajak: "PPN_KELUARAN", status_aktif: true },
            error: null,
          };
        }
        if (table === "tarif_pajak") {
          return {
            data: {
              id_tarif: 1,
              id_jenis_pajak: 1,
              persentase_tarif: 12,
              dasar_pengenaan_pajak: "DPP Nilai Lain = 11/12 x Harga Jual",
              tanggal_mulai_berlaku: "2025-01-01",
              tanggal_akhir_berlaku: null,
            },
            error: null,
          };
        }
        return { data: null, error: null };
      })
    );

    const tarif = await findTarifPPNKeluaranAktif("2026-12-09");
    assert.equal(tarif.id_tarif, 1);
    assert.equal(tarif.persentase_tarif, 12);

    const resolved = await resolveTarifDanHitungPPNKeluaran({
      invoiceDate: "2026-12-09",
      dppKomersialMinor: 1_200_000_000, // Rp12.000.000 -> Nilai Lain Rp11.000.000 -> PPN 12% = Rp1.320.000
    });
    assert.equal(resolved.tarifBps, 1200);
    assert.equal(resolved.skemaDpp, "DPP_NILAI_LAIN_11_12");
    assert.equal(resolved.dppNilaiLainMinor, 1_100_000_000);
    assert.equal(resolved.taxAmountMinor, 132_000_000);
    assert.equal(resolved.grandTotalMinor, 1_332_000_000);
  });

  test("3. Sinkronisasi transaksi & perhitungan_pajak mencegah duplikasi PPN per invoice (idempoten)", async () => {
    process.env.REVENUE_CORE_SYNC_MODE = "active";
    const trxStore: Array<Record<string, unknown>> = [];
    const taxStore: Array<Record<string, unknown>> = [];
    const revSupabase = getRevenueSupabaseAdmin();

    mock.method(revSupabase, "rpc", async (fn: string, params: Record<string, unknown>) => {
      if (fn === "rev_sync_invoice_tax_tx") {
        const invId = params.p_id_invoice;
        const existing = taxStore.find(
          (r) => r.id_invoice === invId && r.status_perhitungan === "Calculated"
        );
        if (existing) {
          return {
            data: { status: "ALREADY_SYNCED", id_perhitungan: existing.id_perhitungan, id_transaksi: existing.id_transaksi },
            error: null,
          };
        }
        const trxId = trxStore.length + 10;
        trxStore.push({ id_transaksi: trxId, nilai_transaksi: params.p_nilai_transaksi });
        const taxRow = {
          id_perhitungan: taxStore.length + 1,
          id_transaksi: trxId,
          id_invoice: invId,
          dpp_komersial: params.p_dpp_komersial,
          dasar_pengenaan_pajak: params.p_dpp_nilai_lain,
          jumlah_pajak: params.p_jumlah_pajak,
          status_perhitungan: "Calculated",
        };
        taxStore.push(taxRow);
        return {
          data: { status: "SYNCED", id_perhitungan: taxRow.id_perhitungan, id_transaksi: trxId },
          error: null,
        };
      }
      return { data: null, error: { code: "PGRST202", message: "not found" } };
    });

    mock.method(revSupabase, "from", (table: string) =>
      createMockQuery(async (q) => {
        if (table === "transaksi" && q.op === "insert") {
          const row = { id_transaksi: trxStore.length + 10, ...(q.payload as Record<string, unknown>) };
          trxStore.push(row);
          return { data: row, error: null };
        }
        if (table === "perhitungan_pajak") {
          if (q.op === "select") {
            const invId = q.filters.find((f) => f[0] === "eq" && f[1] === "id_invoice")?.[2];
            const found = taxStore.find(
              (r) => r.id_invoice === invId && r.status_perhitungan === "Calculated"
            );
            return { data: found ?? null, error: null };
          }
          if (q.op === "insert") {
            const row = { id_perhitungan: taxStore.length + 1, ...(q.payload as Record<string, unknown>) };
            taxStore.push(row);
            return { data: row, error: null };
          }
        }
        return { data: null, error: null };
      })
    );

    const invoiceDto = {
      id: 77,
      invoiceId: 77,
      invoiceNumber: "INV-20261213-001",
      invoiceDate: "2026-12-13",
      dueDate: "2026-12-27",
      customerId: 4,
      customerName: "PT Nusantara Jaya",
      salesOrderId: 1,
      deliveryOrderIds: [1],
      subtotal: 7_500_000_000,
      discountTotal: 750_000_000,
      dpp: 6_750_000_000,
      dppKomersial: 6_750_000_000,
      dppNilaiLain: 6_187_500_000,
      idTarifPpn: 1,
      taxRateBps: 1200,
      taxRate: "12.00",
      taxAmount: 742_500_000,
      grandTotal: 7_492_500_000,
      createdByUserId: "user-1",
    };

    const first = await syncInvoiceToCoreTransaction(invoiceDto);
    assert.equal(first.status, "SYNCED");
    assert.equal(taxStore.length, 1);
    assert.equal(taxStore[0].id_invoice, 77);
    assert.equal(taxStore[0].dpp_komersial, "67500000.00");
    assert.equal(taxStore[0].dasar_pengenaan_pajak, "61875000.00");
    assert.equal(taxStore[0].jumlah_pajak, "7425000.00");

    // Panggilan kedua untuk invoice yang sama tidak boleh membuat baris baru
    const second = await syncInvoiceToCoreTransaction(invoiceDto);
    assert.equal(second.status, "ALREADY_SYNCED");
    assert.equal(taxStore.length, 1);
    assert.equal(trxStore.length, 1);
  });

  test("4. Pembatalan invoice & retur menjaga riwayat pajak (status Cancelled / baris Adjustment)", async () => {
    const taxStore: Array<Record<string, unknown>> = [
      {
        id_perhitungan: 50,
        id_invoice: 88,
        id_jenis_pajak: 1,
        id_tarif: 1,
        dpp_komersial: 12_000_000,
        dasar_pengenaan_pajak: 11_000_000,
        jumlah_pajak: 1_320_000,
        status_perhitungan: "Calculated",
      },
    ];

    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async (q) => {
        if (table === "jenis_pajak") {
          return { data: { id_jenis_pajak: 1, kode_pajak: "PPN_KELUARAN", status_aktif: true }, error: null };
        }
        if (table === "tarif_pajak") {
          return {
            data: {
              id_tarif: 1,
              id_jenis_pajak: 1,
              persentase_tarif: 12,
              dasar_pengenaan_pajak: "DPP Nilai Lain = 11/12 x Harga Jual",
            },
            error: null,
          };
        }
        if (table === "perhitungan_pajak") {
          if (q.op === "select") {
            return { data: taxStore.filter((r) => r.id_invoice === 88), error: null };
          }
          if (q.op === "update") {
            const id = q.filters.find((f) => f[0] === "eq" && f[1] === "id_perhitungan")?.[2];
            const row = taxStore.find((r) => r.id_perhitungan === id);
            if (row) Object.assign(row, q.payload);
            return { data: row ?? null, error: null };
          }
          if (q.op === "insert") {
            const row = { id_perhitungan: taxStore.length + 50, ...(q.payload as Record<string, unknown>) };
            taxStore.push(row);
            return { data: row, error: null };
          }
        }
        return { data: null, error: null };
      })
    );

    // Retur mencatat baris Adjustment negatif tanpa menghapus baris awal
    const adj = await recordPPNKeluaranRetur({
      invoiceId: 88,
      creditNoteId: 9,
      dppKomersialRetur: 6_000_000,
      tanggalRetur: "2026-12-14",
      alasan: "Barang rusak sebagian",
    });
    assert.equal(adj.status_perhitungan, "Adjustment");
    assert.equal(adj.jumlah_pajak, -660_000);
    assert.equal(taxStore.length, 2);

    // Pembatalan mengubah status Calculated -> Cancelled tanpa menghapus riwayat
    const cancelled = await cancelPPNKeluaranForInvoice({
      invoiceId: 88,
      alasan: "Kesalahan penerbitan",
    });
    assert.equal(cancelled.length, 1);
    assert.equal(taxStore[0].status_perhitungan, "Cancelled");
    assert.equal(taxStore.length, 2);
  });

  test("5. Laporan PPN Keluaran merekap DPP Komersial, DPP Nilai Lain, PPN, dan retur per masa pajak", async () => {
    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async () => {
        if (table === "invoices") {
          return {
            data: [
              {
                invoice_id: 1,
                invoice_number: "INV-202612-001",
                invoice_date: "2026-12-09",
                subtotal: 75_000_000,
                discount_amount: 7_500_000,
                dpp: 67_500_000,
                dpp_nilai_lain: 61_875_000,
                ppn: 7_425_000,
                tax_rate_bps: 1200,
                total_amount: 74_925_000,
                invoice_status: "PARTIALLY_PAID",
                core_sync_status: "SYNCED",
                efaktur_number: null,
                sales_orders: {
                  so_id: 1,
                  so_number: "SO-1",
                  customers: { customer_id: 4, customer_name: "PT Nusantara Jaya" },
                },
              },
              {
                invoice_id: 2,
                invoice_number: "INV-202612-002",
                invoice_date: "2026-12-10",
                subtotal: 12_000_000,
                discount_amount: 0,
                dpp: 12_000_000,
                dpp_nilai_lain: 11_000_000,
                ppn: 1_320_000,
                tax_rate_bps: 1200,
                total_amount: 13_320_000,
                invoice_status: "CANCELLED",
                core_sync_status: "DRY_RUN",
                efaktur_number: null,
                sales_orders: null,
              },
            ],
            error: null,
          };
        }
        if (table === "perhitungan_pajak") {
          return {
            data: [
              {
                id_perhitungan: 10,
                id_invoice: 1,
                id_credit_note: 3,
                jumlah_pajak: -425_000,
                tanggal_perhitungan: "2026-12-12",
                status_perhitungan: "Adjustment",
              },
            ],
            error: null,
          };
        }
        return { data: null, error: null };
      })
    );

    const laporan = await getLaporanPPNKeluaran({ tahun_periode: 2026 });
    assert.equal(laporan.ringkasan.total_dpp_komersial, 67_500_000);
    assert.equal(laporan.ringkasan.total_dpp_nilai_lain, 61_875_000);
    assert.equal(laporan.ringkasan.total_ppn_keluaran, 7_425_000);
    assert.equal(laporan.ringkasan.total_ppn_koreksi_retur, -425_000);
    assert.equal(laporan.ringkasan.neto_ppn_keluaran, 7_000_000);
    assert.equal(laporan.rekap_periode[0].jumlah_invoice_aktif, 1);
    assert.equal(laporan.rekap_periode[0].daftar_invoice.length, 2);
  });

  test("6. Otorisasi endpoint Laporan PPN Keluaran & Cancel Invoice menolak tanpa sesi (401)", async () => {
    process.env.REVENUE_USE_CORE_STUBS = "true";
    const reqLaporan = new NextRequest("http://localhost/api/perpajakan/ppn-keluaran/laporan");
    const reqCancel = new NextRequest("http://localhost/api/revenue/invoices/1/cancel", {
      method: "POST",
      body: JSON.stringify({ reason: "Batal" }),
    });

    const r1 = await getLaporanPPNRoute(reqLaporan);
    const r2 = await cancelInvoiceRoute(reqCancel, {
      params: Promise.resolve({ id: "1" }),
    });

    assert.equal(r1.status, 401);
    assert.equal(r2.status, 401);

    const reqRet = new NextRequest("http://localhost/api/revenue/sales-returns", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const reqCn = new NextRequest("http://localhost/api/revenue/credit-notes", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const r3 = await postSalesReturnRoute(reqRet);
    const r4 = await postCreditNoteRoute(reqCn);
    assert.equal(r3.status, 401);
    assert.equal(r4.status, 401);
  });

  test("7. Retur parsial (50%) menghitung proporsi DPP Komersial, DPP Nilai Lain, dan PPN koreksi melalui RPC atomik", async () => {
    process.env.REVENUE_USE_CORE_STUBS = "true";
    const revSupabase = getRevenueSupabaseAdmin();
    let capturedRpcParams: Record<string, unknown> = {};

    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async () => {
        if (table === "jenis_pajak") {
          return { data: { id_jenis_pajak: 1, kode_pajak: "PPN_KELUARAN", status_aktif: true }, error: null };
        }
        if (table === "tarif_pajak") {
          return {
            data: {
              id_tarif: 1,
              id_jenis_pajak: 1,
              persentase_tarif: 12,
              dasar_pengenaan_pajak: "DPP Nilai Lain = 11/12 x Harga Jual",
            },
            error: null,
          };
        }
        return { data: null, error: null };
      })
    );

    mock.method(revSupabase, "rpc", async (fn: string, params: Record<string, unknown>) => {
      if (fn === "rev_issue_credit_note_tx") {
        capturedRpcParams = params;
        return {
          data: {
            cn_id: 21,
            cn_number: params.p_cn_number,
            return_id: params.p_return_id,
            invoice_id: params.p_invoice_id,
            cn_amount: params.p_cn_amount,
            id_perhitungan_pajak: 901,
          },
          error: null,
        };
      }
      return { data: null, error: { code: "PGRST202", message: "not found" } };
    });

    mock.method(revSupabase, "from", (table: string) =>
      createMockQuery(async () => {
        if (table === "sales_returns") {
          return {
            data: {
              return_id: 10,
              invoice_id: 1,
              return_reason: "Barang kemasan penyok 25 dus",
              credit_notes: [],
              sales_return_details: [{ product_id: 1, quantity: 25 }],
            },
            error: null,
          };
        }
        if (table === "invoices") {
          return {
            data: {
              invoice_id: 1,
              so_id: 1,
              do_id: 1,
              invoice_date: "2026-12-09",
              subtotal: 75_000_000,
              discount_amount: 7_500_000,
              dpp: 67_500_000,
              dpp_nilai_lain: 61_875_000,
              ppn: 7_425_000,
              tax_rate_bps: 1200,
              id_tarif_ppn: 1,
              total_amount: 74_925_000,
              invoice_status: "ISSUED",
            },
            error: null,
          };
        }
        if (table === "invoice_details") {
          return {
            data: [{ invoice_detail_id: 1, product_id: 1, quantity: 50, unit_price: 1_500_000 }],
            error: null,
          };
        }
        if (table === "credit_notes") return { data: [], error: null };
        return { data: null, error: null };
      })
    );

    const issued = await issueCreditNote(
      { returnId: 10, cnDate: "2026-12-13", cnNumber: "CN-20261213-PARTIAL" },
      { userId: "22222222-2222-4222-8222-222222222222", role: "FINANCE_STAFF" }
    );

    // 25/50 = 50% -> DPP Komersial = 33.750.000, DPP Nilai Lain = 30.937.500, PPN = 3.712.500, CN = 37.462.500
    assert.equal(issued.dppKomersialRetur, 3_375_000_000);
    assert.equal(issued.dppNilaiLainRetur, 3_093_750_000);
    assert.equal(issued.ppnRetur, 371_250_000);
    assert.equal(issued.cnAmount, 3_746_250_000);
    assert.equal(capturedRpcParams.p_dpp_komersial_retur, "33750000.00");
    assert.equal(capturedRpcParams.p_dpp_nilai_lain_retur, "30937500.00");
    assert.equal(capturedRpcParams.p_ppn_retur, "3712500.00");
    assert.equal(capturedRpcParams.p_cn_amount, "37462500.00");
  });

  test("8. Retur penuh (100%) mengenolkan DPP dan PPN Keluaran tanpa selisih pembulatan", () => {
    const full = hitungProporsiPajakRetur({
      invoiceSubtotalMinor: 7_500_000_000,
      invoiceDppKomersialMinor: 6_750_000_000,
      invoiceDppNilaiLainMinor: 6_187_500_000,
      invoicePpnMinor: 742_500_000,
      invoiceTotalMinor: 7_492_500_000,
      priorCreditedAmountMinor: 0,
      returnedSubtotalMinor: 7_500_000_000,
      tarifBps: 1200,
    });

    assert.equal(full.dppKomersialReturMinor, 6_750_000_000);
    assert.equal(full.dppNilaiLainReturMinor, 6_187_500_000);
    assert.equal(full.ppnReturMinor, 742_500_000);
    assert.equal(full.cnAmountMinor, 7_492_500_000);
  });

  test("9. Idempotency & anti-duplikasi: tolak Credit Note ganda dan retur melebihi kuantitas invoice", async () => {
    const revSupabase = getRevenueSupabaseAdmin();

    mock.method(revSupabase, "from", (table: string) =>
      createMockQuery(async (q) => {
        if (table === "sales_returns") {
          if (q.filters.some((f) => f[0] === "eq" && f[1] === "return_id")) {
            return {
              data: {
                return_id: 10,
                invoice_id: 1,
                credit_notes: [{ cn_id: 21, cn_number: "CN-EXISTING", cn_amount: 1000 }],
                sales_return_details: [{ product_id: 1, quantity: 10 }],
              },
              error: null,
            };
          }
          return { data: [], error: null };
        }
        if (table === "invoices") {
          return { data: { invoice_id: 1, so_id: 1, do_id: 1, invoice_status: "ISSUED" }, error: null };
        }
        if (table === "invoice_details") {
          return { data: [{ product_id: 1, quantity: 50, unit_price: 1_500_000 }], error: null };
        }
        if (table === "credit_notes") return { data: [], error: null };
        return { data: null, error: null };
      })
    );

    await assert.rejects(
      () =>
        issueCreditNote(
          { returnId: 10, cnDate: "2026-12-13" },
          { userId: "22222222-2222-4222-8222-222222222222", role: "FINANCE_STAFF" }
        ),
      /sudah diterbitkan/i
    );

    // Tolak retur melebihi qty invoice (51 > 50)
    await assert.rejects(
      () =>
        createSalesReturn(
          {
            invoiceId: 1,
            returnReason: "Over return",
            items: [{ productId: 1, quantity: 51, itemClassification: "DAMAGED" }],
          },
          { userId: "22222222-2222-4222-8222-222222222222", role: "FINANCE_STAFF" }
        ),
      /melebihi kuantitas invoice/i
    );
  });

  test("10. Kegagalan transaksi pencatatan pajak memicu rollback Credit Note agar data tetap konsisten", async () => {
    const revSupabase = getRevenueSupabaseAdmin();
    let deletedCnId: unknown = null;

    mock.method(supabaseAdmin, "from", (table: string) =>
      createMockQuery(async () => {
        if (table === "jenis_pajak") {
          return { data: { id_jenis_pajak: 1, kode_pajak: "PPN_KELUARAN", status_aktif: true }, error: null };
        }
        if (table === "tarif_pajak") {
          return {
            data: { id_tarif: 1, id_jenis_pajak: 1, persentase_tarif: 12, dasar_pengenaan_pajak: "DPP Nilai Lain = 11/12 x Harga Jual" },
            error: null,
          };
        }
        if (table === "perhitungan_pajak") {
          // Simulasi kegagalan insert pajak pada fallback
          return { data: null, error: { message: "Simulasi gagal insert koreksi PPN" } };
        }
        return { data: null, error: null };
      })
    );

    mock.method(revSupabase, "rpc", async () => ({
      data: null,
      error: { code: "PGRST202", message: "rev_issue_credit_note_tx not found" },
    }));

    mock.method(revSupabase, "from", (table: string) =>
      createMockQuery(async (q) => {
        if (table === "sales_returns") {
          return {
            data: {
              return_id: 11,
              invoice_id: 1,
              return_reason: "Rusak",
              credit_notes: [],
              sales_return_details: [{ product_id: 1, quantity: 10 }],
            },
            error: null,
          };
        }
        if (table === "invoices") {
          return {
            data: {
              invoice_id: 1,
              invoice_date: "2026-12-09",
              subtotal: 75_000_000,
              dpp: 67_500_000,
              dpp_nilai_lain: 61_875_000,
              ppn: 7_425_000,
              tax_rate_bps: 1200,
              id_tarif_ppn: 1,
              total_amount: 74_925_000,
              invoice_status: "ISSUED",
            },
            error: null,
          };
        }
        if (table === "invoice_details") {
          return { data: [{ product_id: 1, quantity: 50, unit_price: 1_500_000 }], error: null };
        }
        if (table === "credit_notes") {
          if (q.op === "insert") return { data: { cn_id: 99, cn_number: "CN-ROLLBACK" }, error: null };
          if (q.op === "delete") {
            deletedCnId = q.filters.find((f) => f[0] === "eq" && f[1] === "cn_id")?.[2];
            return { data: null, error: null };
          }
          return { data: [], error: null };
        }
        return { data: null, error: null };
      })
    );

    await assert.rejects(
      () =>
        issueCreditNote(
          { returnId: 11, cnDate: "2026-12-13" },
          { userId: "22222222-2222-4222-8222-222222222222", role: "FINANCE_STAFF" }
        ),
      /Simulasi gagal insert koreksi PPN/i
    );
    assert.equal(deletedCnId, 99);
  });
});
