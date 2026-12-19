/**
 * Laporan operasional lintas siklus (hanya baca) untuk halaman Laporan:
 * Pendapatan (piutang & kas), Pengeluaran (utang & kas), Penggajian (rekap).
 *
 * Dibaca langsung dari tabel siklus memakai service role, sehingga Finance &
 * Manager tidak terkena 403 dari guard modul siklus. Seluruh tabel menyimpan
 * nominal dalam Rupiah penuh (numeric), bukan minor units; penjumlahan memakai
 * sen BigInt agar tidak ada selisih pembulatan.
 */
import { z } from "zod";

import { supabaseAdmin } from "@/lib/supabase/admin";
import { toCents, toRupiah } from "./laporan-keuangan.service";

const ZERO = BigInt(0);

export const CYCLE_REPORT_CYCLES = ["pendapatan", "pengeluaran", "penggajian"] as const;
export type CycleReportCycle = (typeof CYCLE_REPORT_CYCLES)[number];
export const cycleReportQuerySchema = z.object({
  cycle: z.enum(CYCLE_REPORT_CYCLES, { error: "cycle harus pendapatan, pengeluaran, atau penggajian" }),
});

type Row = Record<string, unknown>;

// Builder PostgREST bertipe generik per tabel; cukup diteruskan apa adanya.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function selectAll(table: string, columns: string, build?: (q: any) => any): Promise<Row[]> {
  const rows: Row[] = [];
  for (let start = 0; ; start += 1000) {
    let query = supabaseAdmin.from(table).select(columns).range(start, start + 999);
    if (build) query = build(query);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...((data ?? []) as unknown as Row[]));
    if (!data || data.length < 1000) return rows;
  }
}

const num = (v: unknown) => toRupiah(toCents(v as string | number | null));
const cents = (v: unknown) => toCents(v as string | number | null);
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const byDateDesc = (key: string, idKey: string) => (a: Row, b: Row) =>
  String(b[key] ?? "").localeCompare(String(a[key] ?? "")) || Number(b[idKey]) - Number(a[idKey]);

async function pendapatanReport() {
  const [invoices, receipts, allocations, salesOrders, customers] = await Promise.all([
    selectAll(
      "invoices",
      "invoice_id,invoice_number,invoice_date,due_date,so_id,total_amount,invoice_status",
      (q) => q.not("invoice_status", "in", "(DRAFT,CANCELLED)"),
    ),
    selectAll(
      "cash_receipts",
      "receipt_id,receipt_number,receipt_date,customer_id,payment_method,amount_received,receipt_status",
      (q) => q.neq("receipt_status", "CANCELLED"),
    ),
    selectAll("receipt_allocations", "receipt_id,invoice_id,applied_amount"),
    selectAll("sales_orders", "so_id,customer_id"),
    selectAll("customers", "customer_id,customer_name"),
  ]);

  const customerName = new Map(customers.map((c) => [Number(c.customer_id), String(c.customer_name)]));
  const customerBySo = new Map(salesOrders.map((s) => [Number(s.so_id), Number(s.customer_id)]));
  const activeReceiptIds = new Set(receipts.map((r) => Number(r.receipt_id)));
  const paidByInvoice = new Map<number, bigint>();
  for (const a of allocations) {
    if (!activeReceiptIds.has(Number(a.receipt_id))) continue;
    const id = Number(a.invoice_id);
    paidByInvoice.set(id, (paidByInvoice.get(id) ?? ZERO) + cents(a.applied_amount));
  }

  let totalInvoiced = ZERO;
  let totalPaid = ZERO;
  let totalOutstanding = ZERO;
  let openInvoiceCount = 0;
  const invoiceRows = invoices.sort(byDateDesc("invoice_date", "invoice_id")).map((inv) => {
    const total = cents(inv.total_amount);
    const paidRaw = paidByInvoice.get(Number(inv.invoice_id)) ?? ZERO;
    const paid = paidRaw > total ? total : paidRaw;
    const remaining = total - paid;
    totalInvoiced += total;
    totalPaid += paid;
    totalOutstanding += remaining;
    if (remaining > ZERO) openInvoiceCount += 1;
    return {
      invoice_id: Number(inv.invoice_id),
      invoice_number: str(inv.invoice_number),
      invoice_date: str(inv.invoice_date),
      due_date: str(inv.due_date),
      customer_name: customerName.get(customerBySo.get(Number(inv.so_id)) ?? -1) ?? null,
      grand_total: toRupiah(total),
      paid_amount: toRupiah(paid),
      remaining_balance: toRupiah(remaining),
      invoice_status: str(inv.invoice_status),
    };
  });

  let totalReceipts = ZERO;
  const receiptRows = receipts.sort(byDateDesc("receipt_date", "receipt_id")).map((r) => {
    totalReceipts += cents(r.amount_received);
    return {
      receipt_id: Number(r.receipt_id),
      receipt_number: str(r.receipt_number),
      receipt_date: str(r.receipt_date),
      customer_name: customerName.get(Number(r.customer_id)) ?? null,
      payment_method: str(r.payment_method),
      total_amount: num(r.amount_received),
      receipt_status: str(r.receipt_status),
    };
  });

  return {
    cycle: "pendapatan" as const,
    piutang: {
      kpi: {
        totalInvoiced: toRupiah(totalInvoiced),
        totalPaid: toRupiah(totalPaid),
        totalOutstanding: toRupiah(totalOutstanding),
        openInvoiceCount,
      },
      items: invoiceRows,
    },
    kas: {
      kpi: { totalReceipts: toRupiah(totalReceipts), receiptCount: receiptRows.length },
      items: receiptRows,
    },
  };
}

async function pengeluaranReport() {
  const [utang, faktur, pemasok, pembayaran] = await Promise.all([
    selectAll(
      "transaksi_utang",
      "utang_id,faktur_id,tanggal_utang,tanggal_jatuh_tempo,jumlah_utang,jumlah_sisa,status_utang",
    ),
    selectAll("faktur_pemasok", "faktur_id,pemasok_id,nomor_faktur"),
    selectAll("pemasok", "pemasok_id,nama_pemasok"),
    selectAll(
      "pembayaran",
      "pembayaran_id,no_pembayaran,tanggal_pembayaran,jumlah_pembayaran,rekening_bank,referensi_pembayaran",
    ),
  ]);
  const fakturById = new Map(faktur.map((f) => [Number(f.faktur_id), f]));
  const pemasokName = new Map(pemasok.map((p) => [Number(p.pemasok_id), String(p.nama_pemasok)]));

  let totalPayables = ZERO;
  let totalRemaining = ZERO;
  let unpaidCount = 0;
  const utangRows = utang.sort(byDateDesc("tanggal_utang", "utang_id")).map((u) => {
    const jumlah = cents(u.jumlah_utang);
    const sisa = cents(u.jumlah_sisa);
    totalPayables += jumlah;
    totalRemaining += sisa;
    if (sisa > ZERO) unpaidCount += 1;
    const f = fakturById.get(Number(u.faktur_id));
    return {
      utang_id: Number(u.utang_id),
      nomor_faktur: str(f?.nomor_faktur),
      nama_pemasok: f ? (pemasokName.get(Number(f.pemasok_id)) ?? null) : null,
      tgl_utang: str(u.tanggal_utang),
      tgl_jatuh_tempo: str(u.tanggal_jatuh_tempo),
      jumlah_utang: toRupiah(jumlah),
      jumlah_sisa: toRupiah(sisa),
      status_utang: str(u.status_utang),
    };
  });

  let totalDisbursed = ZERO;
  const pembayaranRows = pembayaran.sort(byDateDesc("tanggal_pembayaran", "pembayaran_id")).map((p) => {
    totalDisbursed += cents(p.jumlah_pembayaran);
    return {
      pembayaran_id: Number(p.pembayaran_id),
      no_pembayaran: str(p.no_pembayaran),
      tanggal_pembayaran: str(p.tanggal_pembayaran),
      // Tabel pembayaran tidak punya kolom metode/status: rekening sumber dipakai sebagai metode.
      metode_pembayaran: str(p.rekening_bank) ?? "Transfer bank",
      referensi_pembayaran: str(p.referensi_pembayaran),
      jumlah_pembayaran: num(p.jumlah_pembayaran),
      status_pembayaran: "Dibayar",
    };
  });

  return {
    cycle: "pengeluaran" as const,
    utang: {
      kpi: {
        totalPayables: toRupiah(totalPayables),
        totalPaid: toRupiah(totalPayables - totalRemaining),
        totalRemaining: toRupiah(totalRemaining),
        unpaidCount,
      },
      items: utangRows,
    },
    kas: {
      kpi: { totalDisbursed: toRupiah(totalDisbursed), paymentCount: pembayaranRows.length },
      items: pembayaranRows,
    },
  };
}

const PAYROLL_STATUS_LABEL: Record<string, string> = {
  Draft_HRD: "Menunggu persetujuan",
  Approved_Finance: "Disetujui, belum dibayar",
  Paid_Bank: "Dibayar",
};

async function penggajianReport() {
  const [rows, karyawan, slips] = await Promise.all([
    selectAll(
      "penggajian",
      "id_penggajian,id_karyawan,bulan_periode,tahun_periode,gaji_kotor,total_potongan,gaji_bersih,status,tgl_bayar",
    ),
    selectAll("karyawan", "id_karyawan,nama_karyawan,jabatan"),
    selectAll("slip_gaji", "id_penggajian,no_slip"),
  ]);
  const karyawanById = new Map(karyawan.map((k) => [Number(k.id_karyawan), k]));
  const slipByPayroll = new Map(slips.map((s) => [Number(s.id_penggajian), String(s.no_slip)]));

  let totalGross = ZERO;
  let totalDeductions = ZERO;
  let totalNet = ZERO;
  let paidCount = 0;
  let pendingCount = 0;
  type Period = { tahun: number; bulan: number; n: number; gross: bigint; ded: bigint; net: bigint; status: Map<string, number> };
  const periods = new Map<string, Period>();

  const detail = rows
    .sort(
      (a, b) =>
        Number(b.tahun_periode) - Number(a.tahun_periode) ||
        Number(b.bulan_periode) - Number(a.bulan_periode) ||
        Number(a.id_penggajian) - Number(b.id_penggajian),
    )
    .map((r) => {
      const gross = cents(r.gaji_kotor);
      const ded = cents(r.total_potongan);
      const net = cents(r.gaji_bersih);
      const status = String(r.status ?? "");
      totalGross += gross;
      totalDeductions += ded;
      totalNet += net;
      if (status === "Paid_Bank") paidCount += 1;
      else pendingCount += 1;

      const tahun = Number(r.tahun_periode);
      const bulan = Number(r.bulan_periode);
      const key = `${tahun}-${String(bulan).padStart(2, "0")}`;
      const p = periods.get(key) ?? { tahun, bulan, n: 0, gross: ZERO, ded: ZERO, net: ZERO, status: new Map() };
      p.n += 1;
      p.gross += gross;
      p.ded += ded;
      p.net += net;
      p.status.set(status, (p.status.get(status) ?? 0) + 1);
      periods.set(key, p);

      const k = karyawanById.get(Number(r.id_karyawan));
      return {
        id_penggajian: Number(r.id_penggajian),
        periode: key,
        nama_karyawan: str(k?.nama_karyawan),
        jabatan: str(k?.jabatan),
        gaji_kotor: toRupiah(gross),
        total_potongan: toRupiah(ded),
        gaji_bersih: toRupiah(net),
        status,
        status_label: PAYROLL_STATUS_LABEL[status] ?? status,
        no_slip: slipByPayroll.get(Number(r.id_penggajian)) ?? null,
        tgl_bayar: str(r.tgl_bayar),
      };
    });

  const perPeriode = [...periods.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([, p]) => {
      const dominant = [...p.status.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
      return {
        tahun_periode: p.tahun,
        bulan_periode: p.bulan,
        jumlah_karyawan: p.n,
        total_gaji_kotor: toRupiah(p.gross),
        total_potongan: toRupiah(p.ded),
        total_gaji_bersih: toRupiah(p.net),
        status_dominan: dominant,
        status_dominan_label: PAYROLL_STATUS_LABEL[dominant] ?? dominant,
      };
    });

  return {
    cycle: "penggajian" as const,
    rekap: {
      kpi: {
        totalGross: toRupiah(totalGross),
        totalDeductions: toRupiah(totalDeductions),
        totalNet: toRupiah(totalNet),
        paidCount,
        pendingCount,
      },
      perPeriode,
      items: detail,
    },
  };
}

export async function getCycleReport(cycle: CycleReportCycle) {
  switch (cycle) {
    case "pendapatan":
      return pendapatanReport();
    case "pengeluaran":
      return pengeluaranReport();
    case "penggajian":
      return penggajianReport();
  }
}
