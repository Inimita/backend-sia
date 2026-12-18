/**
 * Data dummy 3 bulan ke belakang (September–November 2026) untuk siklus
 * Pendapatan, Pengeluaran, dan Penggajian, mengikuti pola studi kasus
 * "Stukas 3B UltraOps" (PT Ultra Pangan Sejahtera):
 * - Penjualan UHT Cokelat 250 ml Rp50.000/karton, HPP Rp35.000/karton,
 *   ±900 karton per bulan (sesuai satu batch 1.000 karton).
 * - Satu pembelian bahan baku Rp20.000.000 (sebelum pajak) per bulan:
 *   RFQ & PO tgl 4, barang diterima & lolos QC tgl 6, faktur tgl 7, lunas tgl 21.
 * - Gaji dua operator produksi (Rp1.500.000 x 2, dibebankan ke Biaya TKL)
 *   dan satu staf administrasi (Rp2.000.000, beban gaji periode),
 *   tanpa lembur dan potongan. Total bruto Rp5.000.000 per bulan.
 * Kasus Desember sendiri sengaja tidak diisi agar bisa diperagakan lewat UI.
 *
 * Semua dokumen dibuat lewat service/RPC aplikasi yang sama dengan UI, jadi
 * jurnal, buku besar, AR ledger, buku pembantu, slip gaji, dan PPh 21 ikut
 * terbentuk dengan aturan yang sama.
 *
 * Penanda dummy (dipakai juga oleh mode --hapus):
 * - Pendapatan : nomor SO/DO/Invoice/Kuitansi memuat "DMY"; customer CUST-DMY-xx.
 * - Pengeluaran: nomor FPBB/RFQ/PO/GR/Faktur/Pembayaran memuat "DMY";
 *                pemasok PMS-DMY-xx.
 * - Penggajian : karyawan dummy (lihat DUMMY_KARYAWAN), evaluasi kinerja
 *                berketerangan "[DUMMY]", penggajian & absensi mereka.
 *
 * Jalankan dari folder backend-sia:
 *   node --env-file=.env.local node_modules/tsx/dist/cli.mjs --tsconfig tsconfig.json scripts/seed-dummy-3-bulan.ts
 *   ... scripts/seed-dummy-3-bulan.ts --hapus      (hapus semua data dummy)
 *   ... scripts/seed-dummy-3-bulan.ts --siklus=pendapatan,pengeluaran,penggajian
 *
 * Skrip aman dijalankan ulang: dokumen yang nomornya sudah ada dilewati.
 */
import { supabaseAdmin } from "@/lib/supabase/admin";
import * as salesOrders from "@/src/server/revenue/modules/sales-orders/sales-orders.service.js";
import * as deliveryOrders from "@/src/server/revenue/modules/delivery-orders/delivery-orders.service.js";
import * as invoices from "@/src/server/revenue/modules/invoices/invoices.service.js";
import * as cashReceipts from "@/src/server/revenue/modules/cash-receipts/cash-receipts.service.js";
import { getRevenueProductById } from "@/src/server/revenue/core-bridge/inventory.bridge.js";
import {
  createAutoJurnalForPembayaran,
  createAutoJurnalForUtang,
  postJurnal,
} from "@/modules/siklus-pengeluaran/akuntansi/akuntansi.service";
import {
  saveRekapBulanan,
  verifyRekapBulanan,
} from "@/modules/penggajian/absensi/absensi.service";
import {
  createEvaluasi,
  submitEvaluasi,
  validateEvaluasi,
} from "@/modules/penggajian/evaluasi/evaluasi.service";
import {
  approveFinance,
  generateDraftPenggajian,
  payPayroll,
} from "@/modules/penggajian/payroll/payroll.service";

// Katalog & stok produk pendapatan berjalan di mode stub, sama seperti di Vercel.
process.env.REVENUE_USE_CORE_STUBS ??= "true";
process.env.REVENUE_INVENTORY_SOURCE ??= "memory"; // katalog stukas diatur di memori skrip

const TAHUN = 2026;
const BULAN = [9, 10, 11] as const;
const DUMMY_EVAL_TAG = "[DUMMY]";

// Pengguna aplikasi yang menjalankan setiap peran (id_user & auth uuid).
const USERS = {
  julian: { id: 5, auth: "cac5c4c2-abcc-4b0a-99ca-54b85e3a43f8", role: "OPERATIONS_STAFF" },
  kalea: { id: 10, auth: "6f3c38cf-c0ae-498f-b271-5189380ca315", role: "MANAGER_APPROVER" },
  ariliyah: { id: 14, auth: "846a6857-a434-4488-8708-230ec95f7d77", role: "MANAGER_APPROVER" },
  segaraalam: { id: 21, auth: "4601642c-8b6b-44dc-a1ba-ba7b1e01a4c6", role: "OPERATIONS_STAFF" },
  mia: { id: 6 },
  udin: { id: 4 },
  rafael: { id: 22 },
  bagas: { id: 9 },
  budi: { id: 3 },
  sugatra: { id: 11 },
  michelle: { id: 13 },
} as const;

function revenueActor(user: { id: number; auth: string; role: string }) {
  return {
    userId: user.auth,
    appUserId: user.id,
    role: user.role,
    active: true,
    cycles: ["pendapatan"],
    duties: [],
    isStub: false,
  };
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const ymd = (bulan: number, hari: number, tahun = TAHUN) =>
  `${tahun}-${pad(bulan)}-${pad(hari)}`;
const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const lastDay = (bulan: number) => new Date(Date.UTC(TAHUN, bulan, 0)).getUTCDate();
const hariKerja = (bulan: number) => {
  let n = 0;
  for (let d = 1; d <= lastDay(bulan); d += 1) {
    const day = new Date(Date.UTC(TAHUN, bulan - 1, d)).getUTCDay();
    if (day >= 1 && day <= 5) n += 1;
  }
  return n;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function must(result: { data: any; error: unknown }, label: string): any {
  if (result.error) {
    const err = result.error as { message?: string };
    throw new Error(`${label}: ${err.message ?? JSON.stringify(result.error)}`);
  }
  return result.data;
}

const log = (...args: unknown[]) => console.log(...args);

// ─────────────────────────────────────────────────────────────
// PENDAPATAN
// ─────────────────────────────────────────────────────────────

const DUMMY_CUSTOMERS = [
  {
    customer_code: "CUST-DMY-01",
    customer_name: "PT Alfa Mitra Distribusi",
    billing_address: "Jl. Gatot Subroto Kav. 12, Jakarta Selatan",
    shipping_address: "Gudang Cakung Blok B-7, Jakarta Timur",
    customer_type: "DISTRIBUTOR",
    region: "DKI Jakarta",
    payment_term_days: 30,
    credit_limit: 900000000,
  },
  {
    customer_code: "CUST-DMY-02",
    customer_name: "CV Berkah Retail Semarang",
    billing_address: "Jl. Pandanaran No. 88, Semarang",
    shipping_address: "Jl. Pandanaran No. 88, Semarang",
    customer_type: "RETAIL",
    region: "Jawa Tengah",
    payment_term_days: 14,
    credit_limit: 150000000,
  },
  {
    customer_code: "CUST-DMY-03",
    customer_name: "PT Nusantara Modern Mart",
    billing_address: "Jl. Diponegoro No. 21, Yogyakarta",
    shipping_address: "DC Sleman, Jl. Magelang Km 9, Yogyakarta",
    customer_type: "B2B",
    region: "DI Yogyakarta",
    payment_term_days: 30,
    credit_limit: 500000000,
  },
] as const;

type SoPlan = {
  hari: number;
  customer: number; // indeks ke daftar customer (0-5)
  metode: "KREDIT" | "TUNAI";
  items: { productId: number; quantity: number }[];
  dibayar: "LUNAS" | "SEBAGIAN" | "BELUM";
};

// Produk studi kasus: UHT Cokelat 250 ml (katalog pendapatan productId 2).
const PRODUK_STUKAS = 2;
const HARGA_JUAL_STUKAS_MINOR = 5000000; // Rp50.000/karton
const HPP_STUKAS_MINOR = 3500000; // Rp35.000/karton

/**
 * Harga & HPP UHT Cokelat di katalog pendapatan berbeda dengan studi kasus.
 * Skrip hanya menyesuaikan katalog di memori proses skrip ini (stub inventory),
 * tanpa mengubah modul pendapatan. Stok dibuat cukup karena barang jadi
 * dianggap berasal dari batch produksi bulanan 1.000 karton.
 */
function terapkanKatalogStukas() {
  getRevenueProductById(PRODUK_STUKAS); // inisialisasi store stub
  const store = (globalThis as unknown as {
    __revenueInventoryStubStore?: Map<string, Record<string, number>>;
  }).__revenueInventoryStubStore;
  const record = store?.get(String(PRODUK_STUKAS));
  if (!record) throw new Error("Produk UHT Cokelat 250 ml tidak ada di katalog pendapatan");
  record.sellingPriceMinor = HARGA_JUAL_STUKAS_MINOR;
  record.unitCostMinor = HPP_STUKAS_MINOR;
  record.qtyOnHand = 100000;
  record.qtyReserved = 0;
  record.qtyHeld = 0;
}

// 900 karton per bulan dari satu batch 1.000 karton: 2 penjualan kredit + 1 tunai.
// November sengaja menyisakan satu piutang yang belum jatuh tempo.
function soPlans(bulan: number): SoPlan[] {
  return [
    { hari: 3, customer: 0, metode: "KREDIT", dibayar: "LUNAS",
      items: [{ productId: PRODUK_STUKAS, quantity: 500 }] },
    { hari: 10, customer: 3, metode: "KREDIT", dibayar: bulan === 11 ? "BELUM" : "LUNAS",
      items: [{ productId: PRODUK_STUKAS, quantity: 300 }] },
    { hari: 17, customer: 4, metode: "TUNAI", dibayar: "LUNAS",
      items: [{ productId: PRODUK_STUKAS, quantity: 100 }] },
  ];
}

async function ensureDummyCustomers() {
  const ids: number[] = [];
  for (const c of DUMMY_CUSTOMERS) {
    const existing = must(
      await supabaseAdmin.from("customers").select("customer_id").eq("customer_code", c.customer_code).maybeSingle(),
      "cek customer",
    );
    if (existing) {
      ids.push(Number(existing.customer_id));
      continue;
    }
    const created = must(
      await supabaseAdmin.from("customers").insert({ ...c, customer_status: "ACTIVE" }).select("customer_id").single(),
      `buat customer ${c.customer_code}`,
    );
    ids.push(Number(created.customer_id));
  }
  return ids;
}

async function seedPendapatan() {
  log("\n=== Pendapatan ===");
  const base = must(
    await supabaseAdmin.from("customers").select("customer_id").in("customer_code", ["CUST-0001", "CUST-0002", "CUST-0003"]).order("customer_code"),
    "customer dasar",
  ).map((r: { customer_id: number }) => Number(r.customer_id));
  const customers = [...base, ...(await ensureDummyCustomers())];
  if (customers.length < 6) throw new Error("Customer CUST-0001..0003 belum lengkap");

  terapkanKatalogStukas();
  const sales = revenueActor(USERS.julian);
  const approver = revenueActor(USERS.kalea);
  const warehouse = revenueActor(USERS.segaraalam);
  const finance = revenueActor(USERS.ariliyah);

  for (const bulan of BULAN) {
    for (const [i, plan] of soPlans(bulan).entries()) {
      const urut = `${TAHUN}${pad(bulan)}-DMY${pad(i + 1)}`;
      const soNumber = `SO-${urut}`;
      const soDate = ymd(bulan, plan.hari);

      const existing = must(
        await supabaseAdmin.from("sales_orders").select("so_id").eq("so_number", soNumber).maybeSingle(),
        "cek SO",
      );
      if (existing) {
        log(`  ${soNumber} sudah ada, dilewati`);
        continue;
      }

      let so = (await salesOrders.createSalesOrder(
        {
          soNumber,
          customerId: customers[plan.customer],
          soDate,
          orderChannel: i % 2 === 0 ? "DIRECT" : "EMAIL",
          paymentMethod: plan.metode,
          customerPoNumber: `PO-CUST-${urut}`,
          warehouseName: "Gudang Jadi Cimahi",
          items: plan.items,
        },
        sales,
      )) as Record<string, unknown>;
      const soId = Number(so.soId ?? so.id);

      const header = async () =>
        must(
          await supabaseAdmin.from("sales_orders").select("order_status, credit_status, version").eq("so_id", soId).single(),
          "baca SO",
        ) as { order_status: string; credit_status: string; version: number };

      let h = await header();
      if (h.credit_status === "PENDING") {
        so = (await salesOrders.decideCreditApproval(
          String(soId),
          { expectedVersion: h.version, decision: "APPROVED", notes: "Disetujui (data dummy)" },
          approver,
        )) as Record<string, unknown>;
        h = await header();
      }
      if (h.order_status === "DRAFT" || h.order_status === "PENDING_APPROVAL") {
        await salesOrders.confirmSalesOrder(String(soId), { expectedVersion: h.version }, sales);
      }

      // Pengiriman & tanda terima
      const doNumber = `DO-${urut}`;
      const deliveryDate = addDays(soDate, 1);
      const createdDo = (await deliveryOrders.createDeliveryOrder(
        {
          salesOrderId: soId,
          doNumber,
          deliveryDate,
          items: plan.items.map((it) => ({ productId: it.productId, quantity: it.quantity })),
          notes: "Pengiriman data dummy",
        },
        warehouse,
      )) as Record<string, unknown>;
      const doId = Number(createdDo.doId ?? createdDo.id ?? createdDo.deliveryOrderId);
      const signDate = addDays(deliveryDate, 1);
      await deliveryOrders.signDeliveryOrder(
        String(doId),
        {
          receiverName: "Penerima Gudang Customer",
          signedDoDate: signDate,
          signedAt: `${signDate}T10:00:00+07:00`,
          proofUrl: `dummy://bukti-terima/${doNumber}`,
        },
        warehouse,
      );

      // Penjualan tunai sudah dijurnal saat SO dibuat; tidak ditagih ulang.
      if (plan.metode === "TUNAI") {
        log(`  ${soNumber} (tunai) dikirim ${deliveryDate}`);
        continue;
      }

      const invoiceNumber = `INV-${urut}`;
      const invoiceDate = signDate;
      const inv = (await invoices.createCustomerInvoice(
        {
          salesOrderId: soId,
          deliveryOrderIds: [doId],
          invoiceNumber,
          issuedAt: invoiceDate,
          notes: "Faktur data dummy",
        },
        finance,
      )) as Record<string, unknown>;
      const invoiceId = Number(inv.invoiceId ?? inv.id);

      if (plan.dibayar !== "BELUM") {
        const invRow = must(
          await supabaseAdmin.from("invoices").select("total_amount, due_date").eq("invoice_id", invoiceId).single(),
          "baca invoice",
        ) as { total_amount: number; due_date: string };
        const totalMinor = Math.round(Number(invRow.total_amount) * 100);
        const amountMinor = plan.dibayar === "LUNAS" ? totalMinor : Math.round(totalMinor * 0.4);
        const receiptDate = addDays(invoiceDate, 7);
        await cashReceipts.createCashReceipt(
          {
            customerId: customers[plan.customer],
            receiptNumber: `RCP-${urut}`,
            receivedAt: receiptDate,
            paymentMethod: "BANK_TRANSFER",
            bankAccountRef: "BCA 123-456-7890 (Operasional)",
            bankReferenceNumber: `TRF-${urut}`,
            totalAmount: amountMinor,
            allocations: [{ invoiceId, amount: amountMinor }],
            notes: "Penerimaan kas data dummy",
          },
          finance,
        );
      }
      log(`  ${soNumber} -> ${invoiceNumber} (${plan.dibayar})`);
    }
  }
}

// ─────────────────────────────────────────────────────────────
// PENGELUARAN
// ─────────────────────────────────────────────────────────────

const DUMMY_PEMASOK = [
  { kode_pemasok: "PMS-DMY-01", nama_pemasok: "PT Sumber Susu Nusantara", jenis_pemasok: "Bahan Baku",
    alamat: "Cisarua, Bandung Barat", nomor_pajak: "02.345.678.9-421.000", termin_pembayaran: "30 Hari",
    skor_kualitas: 92, skor_pengiriman: 90 },
  { kode_pemasok: "PMS-DMY-02", nama_pemasok: "CV Mitra Bahan Pangan", jenis_pemasok: "Bahan Baku",
    alamat: "Cimahi, Jawa Barat", nomor_pajak: "03.456.789.0-421.000", termin_pembayaran: "30 Hari",
    skor_kualitas: 88, skor_pengiriman: 86 },
  { kode_pemasok: "PMS-DMY-03", nama_pemasok: "PT Agro Kakao Lestari", jenis_pemasok: "Bahan Baku",
    alamat: "Makassar, Sulawesi Selatan", nomor_pajak: "01.567.890.1-801.000", termin_pembayaran: "30 Hari",
    skor_kualitas: 90, skor_pengiriman: 93 },
] as const;

type PoPlan = {
  hari: number;
  pemasok: number;
  items: { bahan_id: number; jumlah: number; harga: number; satuan: string }[];
  bayar: "LUNAS" | "SEBAGIAN" | "BELUM";
};

// Satu PO per bulan untuk kekurangan bahan UHT Cokelat, total Rp20.000.000:
// susu segar 6.000 L (Rp9.000.000), susu bubuk 500 kg (Rp3.000.000),
// kakao 250 kg (Rp4.100.000), karton aseptik 16.250 pcs (Rp3.900.000).
function poPlans(bulan: number): PoPlan[] {
  return [
    { hari: 3, pemasok: (bulan - 9) % DUMMY_PEMASOK.length, bayar: "LUNAS",
      items: [{ bahan_id: 1, jumlah: 6000, harga: 1500, satuan: "L" },
              { bahan_id: 2, jumlah: 500, harga: 6000, satuan: "kg" },
              { bahan_id: 3, jumlah: 250, harga: 16400, satuan: "kg" },
              { bahan_id: 6, jumlah: 16250, harga: 240, satuan: "pcs" }] },
  ];
}

async function ensureDummyPemasok() {
  const ids: number[] = [];
  for (const p of DUMMY_PEMASOK) {
    const existing = must(
      await supabaseAdmin.from("pemasok").select("pemasok_id").eq("kode_pemasok", p.kode_pemasok).maybeSingle(),
      "cek pemasok",
    );
    if (existing) {
      ids.push(Number(existing.pemasok_id));
      continue;
    }
    const created = must(
      await supabaseAdmin
        .from("pemasok")
        .insert({ ...p, status_kualifikasi: "Terverifikasi", status: "Aktif", legalitas_berlaku_sampai: "2027-12-31" })
        .select("pemasok_id")
        .single(),
      `buat pemasok ${p.kode_pemasok}`,
    );
    ids.push(Number(created.pemasok_id));
  }
  return ids;
}

async function insertOne<T = Record<string, unknown>>(table: string, row: Record<string, unknown>, select: string) {
  return must(await supabaseAdmin.from(table).insert(row).select(select).single(), `insert ${table}`) as T;
}

async function seedPengeluaran() {
  log("\n=== Pengeluaran ===");
  const pemasok = await ensureDummyPemasok();

  for (const bulan of BULAN) {
    for (const [i, plan] of poPlans(bulan).entries()) {
      const urut = `${TAHUN}${pad(bulan)}-DMY${pad(i + 1)}`;
      const noPermintaan = `FPBB-${urut}`;
      const existing = must(
        await supabaseAdmin.from("permintaan_bahan").select("permintaan_id").eq("no_permintaan", noPermintaan).maybeSingle(),
        "cek FPBB",
      );
      if (existing) {
        log(`  ${noPermintaan} sudah ada, dilewati`);
        continue;
      }

      const tglFpbb = ymd(bulan, plan.hari);
      const pemasokId = pemasok[plan.pemasok];
      const subtotal = plan.items.reduce((s, it) => s + it.jumlah * it.harga, 0);

      // 1. FPBB dari PPIC, diverifikasi gudang
      const fpbb = await insertOne<{ permintaan_id: number }>("permintaan_bahan", {
        no_permintaan: noPermintaan,
        tanggal_permintaan: tglFpbb,
        tanggal_dibutuhkan: addDays(tglFpbb, 10),
        no_perintah_produksi: `PRD-${urut}`,
        pemohon_id: USERS.mia.id,
        departemen: "Produksi",
        alasan: "Kebutuhan bahan untuk jadwal produksi bulanan (data dummy).",
        prioritas: i === 0 ? "Tinggi" : "Normal",
        status: "Terverifikasi",
        diverifikasi_oleh: USERS.segaraalam.id,
        tanggal_verifikasi: addDays(tglFpbb, 1),
      }, "permintaan_id");
      must(await supabaseAdmin.from("detail_permintaan_bahan").insert(
        plan.items.map((it) => ({
          permintaan_id: fpbb.permintaan_id, bahan_id: it.bahan_id, jumlah: it.jumlah,
          satuan: it.satuan, stok_tersedia: 0, jumlah_dibeli: it.jumlah,
        })),
      ), "detail FPBB");

      // 2. RFQ → penawaran terpilih
      const tglRfq = addDays(tglFpbb, 1);
      const rfq = await insertOne<{ rfq_id: number }>("rfq", {
        no_rfq: `RFQ-${urut}`, permintaan_id: fpbb.permintaan_id, pemasok_id: pemasokId,
        dibuat_oleh: USERS.udin.id, tanggal_rfq: tglRfq, tanggal_penawaran: addDays(tglRfq, 1),
        berlaku_sampai: addDays(tglRfq, 14), nilai_penawaran: subtotal, skor_evaluasi: 88,
        status_pemilihan: "Terpilih", status: "Dipilih",
        dasar_pemilihan: "Harga kompetitif, mutu sesuai spesifikasi, dan pengiriman tepat waktu (data dummy).",
      }, "rfq_id");
      const rfqPemasok = await insertOne<{ rfq_pemasok_id: number }>("rfq_pemasok", {
        rfq_id: rfq.rfq_id, pemasok_id: pemasokId, status: "Dipilih", tanggal_dikirim: tglRfq,
      }, "rfq_pemasok_id");
      must(await supabaseAdmin.from("penawaran_rfq").insert({
        rfq_pemasok_id: rfqPemasok.rfq_pemasok_id, tanggal_penawaran: addDays(tglRfq, 1),
        berlaku_sampai: addDays(tglRfq, 14), nilai_penawaran: subtotal, skor_evaluasi: 88,
        dasar_evaluasi: "Penawaran terbaik (data dummy).", status: "Terpilih",
      }), "penawaran");

      // 3. PO disetujui manajer
      const tglPo = tglRfq;
      const termin = DUMMY_PEMASOK[plan.pemasok].termin_pembayaran;
      const po = await insertOne<{ po_id: number }>("pesanan_pembelian", {
        no_po: `PO-${urut}`, permintaan_id: fpbb.permintaan_id, rfq_id: rfq.rfq_id, pemasok_id: pemasokId,
        dibuat_oleh: USERS.udin.id, tanggal_po: tglPo, tanggal_pengiriman: addDays(tglPo, 2),
        alamat_pengiriman: "Gudang Bahan Baku Padalarang", termin_pembayaran: termin,
        subtotal, jumlah_pajak: 0, jumlah_total: subtotal, status_persetujuan: "Disetujui",
        tanggal_dikirim: tglPo,
      }, "po_id");
      must(await supabaseAdmin.from("detail_po").insert(plan.items.map((it) => ({
        po_id: po.po_id, bahan_id: it.bahan_id, jumlah: it.jumlah, harga_satuan: it.harga,
        total_baris: it.jumlah * it.harga,
      }))), "detail PO");

      // 4. Penerimaan barang lolos QC
      const tglGr = addDays(tglPo, 2);
      const gr = await insertOne<{ penerimaan_id: number }>("penerimaan_barang", {
        no_penerimaan: `GR-${urut}`, po_id: po.po_id, tanggal_penerimaan: tglGr,
        diterima_oleh: USERS.segaraalam.id, status_qc: "Lolos", qc_oleh: USERS.rafael.id,
        tanggal_qc: tglGr, catatan_selisih: "Seluruh bahan lolos pemeriksaan mutu (data dummy).",
        nomor_surat_jalan: `SJ-${urut}`,
      }, "penerimaan_id");
      must(await supabaseAdmin.from("detail_penerimaan_barang").insert(plan.items.map((it) => ({
        penerimaan_id: gr.penerimaan_id, bahan_id: it.bahan_id, jumlah_dipesan: it.jumlah,
        jumlah_diterima: it.jumlah, jumlah_lolos: it.jumlah, jumlah_ditolak: 0,
        nomor_batch: `BTC-${urut}`, lokasi_penyimpanan: "Gudang Bahan Baku Padalarang",
      }))), "detail GR");

      // 5. Faktur pemasok (3-way match cocok) → utang
      const tglFaktur = addDays(tglGr, 1);
      const jatuhTempo = addDays(tglFaktur, Number.parseInt(termin, 10) || 30);
      const faktur = await insertOne<{ faktur_id: number }>("faktur_pemasok", {
        pemasok_id: pemasokId, nomor_faktur: `INV-SUP-${urut}`, tanggal_faktur: tglFaktur,
        tanggal_jatuh_tempo: jatuhTempo, subtotal, jumlah_pajak: 0, total_faktur: subtotal,
        status_pencocokan: "Cocok", dicatat_oleh: USERS.budi.id, po_id: po.po_id,
      }, "faktur_id");
      must(await supabaseAdmin.from("detail_faktur_pemasok").insert(plan.items.map((it) => ({
        faktur_id: faktur.faktur_id, bahan_id: it.bahan_id, jumlah_ditagihkan: it.jumlah,
        harga_satuan: it.harga, subtotal: it.jumlah * it.harga,
      }))), "detail faktur");

      const bayar = plan.bayar === "LUNAS" ? subtotal : plan.bayar === "SEBAGIAN" ? Math.round(subtotal * 0.5) : 0;
      const sisa = subtotal - bayar;
      const utang = await insertOne<{ utang_id: number }>("transaksi_utang", {
        faktur_id: faktur.faktur_id, po_id: po.po_id, penerimaan_id: gr.penerimaan_id,
        tanggal_utang: tglFaktur, tanggal_jatuh_tempo: jatuhTempo, jumlah_utang: subtotal,
        jumlah_sisa: subtotal, status_utang: "Belum Dibayar", dicatat_oleh: USERS.budi.id,
      }, "utang_id");

      const jurnalUtang = await createAutoJurnalForUtang({
        utangId: utang.utang_id, tanggalJurnal: tglFaktur, jumlahUtang: subtotal, pemasokId,
        nomorFaktur: `INV-SUP-${urut}`, namaPemasok: DUMMY_PEMASOK[plan.pemasok].nama_pemasok,
        actorId: USERS.budi.id,
      });
      await postJurnal(jurnalUtang.jurnal_id, USERS.budi.id);

      // 6. Pembayaran utang
      if (bayar > 0) {
        const tglBayar = addDays(tglFaktur, 14);
        const pembayaran = await insertOne<{ pembayaran_id: number }>("pembayaran", {
          no_pembayaran: `PAY-${urut}`, tanggal_pembayaran: tglBayar, jumlah_pembayaran: bayar,
          rekening_bank: "Bank BCA - Rekening Operasional", referensi_pembayaran: `TRF-OUT-${urut}`,
          diotorisasi_oleh: USERS.bagas.id, dibayar_oleh: USERS.budi.id,
        }, "pembayaran_id");
        must(await supabaseAdmin.from("alokasi_pembayaran_utang").insert({
          pembayaran_id: pembayaran.pembayaran_id, utang_id: utang.utang_id, jumlah_alokasi: bayar,
        }), "alokasi pembayaran");
        must(await supabaseAdmin.from("transaksi_utang").update({
          jumlah_sisa: sisa, status_utang: sisa === 0 ? "Lunas" : "Dibayar Sebagian",
        }).eq("utang_id", utang.utang_id), "update utang");

        const jurnalBayar = await createAutoJurnalForPembayaran({
          pembayaranId: pembayaran.pembayaran_id, noPembayaran: `PAY-${urut}`,
          tanggalPembayaran: tglBayar, jumlahPembayaran: bayar,
          allocations: [{ utang_id: utang.utang_id, pemasok_id: pemasokId, jumlah_alokasi: bayar, sisa_baru: sisa }],
          actorId: USERS.budi.id,
        });
        await postJurnal(jurnalBayar.jurnal_id, USERS.budi.id);
      }
      log(`  PO-${urut} Rp${subtotal.toLocaleString("id-ID")} (${plan.bayar})`);
    }
  }
}

// ─────────────────────────────────────────────────────────────
// PENGGAJIAN
// ─────────────────────────────────────────────────────────────

// Validator evaluasi kinerja: Ahmad (HR & Payroll, user 7 / karyawan 10).
const HR_VALIDATOR = { id_user: 7, id_karyawan: 10 };

// Karyawan studi kasus: dua operator produksi dan satu staf administrasi.
// Atasan langsung punya akun aplikasi agar evaluasi kinerja bisa dibuat:
// operator → Mila (Manager Produksi, karyawan 11 / user 8),
// staf administrasi → Serana (Manager Finance, karyawan 18 / user 15).
const DUMMY_KARYAWAN = [
  { nama_karyawan: "Rudi Hartono", jabatan: "Operator Produksi", gaji_pokok: 1500000,
    id_departemen: 3, id_atasan: 11, atasan_user: 8, tkl: true },
  { nama_karyawan: "Dedi Kurniawan", jabatan: "Operator Produksi", gaji_pokok: 1500000,
    id_departemen: 3, id_atasan: 11, atasan_user: 8, tkl: true },
  { nama_karyawan: "Sinta Lestari", jabatan: "Staf Administrasi", gaji_pokok: 2000000,
    id_departemen: 1, id_atasan: 18, atasan_user: 15, tkl: false },
] as const;
const DUMMY_KARYAWAN_MASUK = "2026-01-05";
const AKUN_BIAYA_TKL = 6; // 5101 Biaya Tenaga Kerja Langsung

async function ensureDummyKaryawan() {
  const result: { id_karyawan: number; spec: (typeof DUMMY_KARYAWAN)[number] }[] = [];
  for (const spec of DUMMY_KARYAWAN) {
    const existing = must(
      await supabaseAdmin.from("karyawan").select("id_karyawan")
        .eq("nama_karyawan", spec.nama_karyawan).eq("tanggal_masuk", DUMMY_KARYAWAN_MASUK).maybeSingle(),
      "cek karyawan",
    );
    if (existing) {
      result.push({ id_karyawan: Number(existing.id_karyawan), spec });
      continue;
    }
    const created = await insertOne<{ id_karyawan: number }>("karyawan", {
      nama_karyawan: spec.nama_karyawan, jabatan: spec.jabatan, tanggal_masuk: DUMMY_KARYAWAN_MASUK,
      status_ptkp: "TK/0", gaji_pokok: spec.gaji_pokok, tunjangan_jabatan: 0, tarif_transport_harian: 0,
      id_departemen: spec.id_departemen, id_atasan: spec.id_atasan,
    }, "id_karyawan");
    result.push({ id_karyawan: Number(created.id_karyawan), spec });
  }
  return result;
}

async function seedPenggajian() {
  log("\n=== Penggajian ===");
  const karyawan = await ensureDummyKaryawan();

  for (const bulan of BULAN) {
    const periode = `${TAHUN}-${pad(bulan)}`;
    const awal = ymd(bulan, 1);
    const akhir = ymd(bulan, lastDay(bulan));
    const jamKerja = hariKerja(bulan) * 8;

    for (const { id_karyawan, spec } of karyawan) {
      const sudahAda = must(
        await supabaseAdmin.from("penggajian").select("id_penggajian")
          .eq("id_karyawan", id_karyawan).eq("bulan_periode", bulan).eq("tahun_periode", TAHUN).maybeSingle(),
        "cek penggajian",
      );
      if (sudahAda) continue;

      const [absAda, evalAda] = await Promise.all([
        supabaseAdmin.from("absensi").select("id_absensi", { count: "exact", head: true })
          .eq("id_karyawan", id_karyawan).gte("tanggal", awal).lte("tanggal", akhir),
        supabaseAdmin.from("evaluasi_kinerja").select("id_evaluasi", { count: "exact", head: true })
          .eq("id_karyawan", id_karyawan).eq("periode_evaluasi", periode),
      ]);
      if ((absAda.count ?? 0) > 0 || (evalAda.count ?? 0) > 0) {
        log(`  ${periode} ${spec.nama_karyawan}: sudah ada absensi/evaluasi, dilewati`);
        continue;
      }

      // 1. Kehadiran penuh tanpa lembur, diverifikasi HR
      await saveRekapBulanan({
        id_karyawan, bulan, tahun: TAHUN, jam_kerja: jamKerja,
        jam_lembur: 0, jam_per_hari: 8, shift_kerja: "Pagi",
      });
      await verifyRekapBulanan({ id_karyawan, bulan, tahun: TAHUN, status_verifikasi: "Terverifikasi" });
      const k = { id_karyawan, id_atasan: spec.id_atasan };
      const atasanUser = spec.atasan_user;

      // 2. Evaluasi kinerja: atasan menilai & submit, HR memvalidasi
      const skor = 78 + ((k.id_karyawan * 7 + bulan) % 18);
      const atasan = { id_user: Number(atasanUser), id_karyawan: Number(k.id_atasan) };
      const evaluasi = (await createEvaluasi(atasan, {
        id_karyawan: k.id_karyawan,
        periode_evaluasi: periode,
        skor_kinerja: skor,
        keterangan_evaluasi: `${DUMMY_EVAL_TAG} Kinerja ${skor >= 90 ? "sangat baik" : "baik"} periode ${periode}`,
      })) as { id_evaluasi: number };
      await submitEvaluasi(Number(evaluasi.id_evaluasi), atasan);
      await validateEvaluasi(Number(evaluasi.id_evaluasi), HR_VALIDATOR, { catatan: "Tervalidasi (data dummy)" });

      // 3. Draft gaji (tanpa BPJS/potongan) → persetujuan manajer → pencairan finance.
      //    Gaji operator dibebankan ke Biaya TKL, staf administrasi ke beban gaji periode.
      const draft = (await generateDraftPenggajian({
        id_karyawan, bulan_periode: bulan, tahun_periode: TAHUN,
        hitung_bpjs_otomatis: false, ikut_bpjs_kesehatan: false, ikut_bpjs_ketenagakerjaan: false,
      })) as { id_penggajian: number };
      const id = Number(draft.id_penggajian);
      await approveFinance(id, USERS.sugatra.id, {
        tgl_jurnal: akhir,
        ...(spec.tkl ? { akun_beban_gaji_id: AKUN_BIAYA_TKL } : {}),
      });
      await payPayroll(id, { tgl_bayar: akhir }, USERS.michelle.id);
      log(`  ${periode} ${spec.nama_karyawan}: penggajian #${id} dibayar`);
    }
  }
}

// ─────────────────────────────────────────────────────────────
// HAPUS DATA DUMMY
// ─────────────────────────────────────────────────────────────

async function deleteJurnal(ids: number[]) {
  if (ids.length === 0) return;
  const details = must(await supabaseAdmin.from("jurnal_detail").select("jurnal_detail_id").in("jurnal_id", ids), "detail jurnal")
    .map((r: { jurnal_detail_id: number }) => r.jurnal_detail_id);
  if (details.length) must(await supabaseAdmin.from("buku_besar").delete().in("jurnal_detail_id", details), "hapus buku besar");
  must(await supabaseAdmin.from("buku_pembantu").delete().in("jurnal_id", ids), "hapus buku pembantu");
  must(await supabaseAdmin.from("jurnal_detail").delete().in("jurnal_id", ids), "hapus detail jurnal");
  must(await supabaseAdmin.from("jurnal").delete().in("jurnal_id", ids), "hapus jurnal");
}

const idsOf = (rows: Record<string, unknown>[] | null, key: string) =>
  (rows ?? []).map((r) => Number(r[key]));

async function hapusPendapatan() {
  const sos = must(await supabaseAdmin.from("sales_orders").select("so_id, so_number").like("so_number", "SO-%-DMY%"), "SO dummy");
  const soIds = idsOf(sos, "so_id");
  if (soIds.length === 0) return;
  const inv = must(await supabaseAdmin.from("invoices").select("invoice_id, invoice_number").in("so_id", soIds), "invoice dummy");
  const invIds = idsOf(inv, "invoice_id");
  const dos = must(await supabaseAdmin.from("delivery_orders").select("do_id").in("so_id", soIds), "DO dummy");
  const doIds = idsOf(dos, "do_id");
  const rcp = must(await supabaseAdmin.from("cash_receipts").select("receipt_id").like("receipt_number", "RCP-%-DMY%"), "kuitansi dummy");
  const rcpIds = idsOf(rcp, "receipt_id");

  // Deskripsi jurnal pendapatan selalu memuat nomor SO/Invoice/Kuitansi (semuanya "-DMY").
  const jurnal = must(
    await supabaseAdmin.from("jurnal").select("jurnal_id").eq("siklus", "pendapatan").like("deskripsi", "%-DMY%"),
    "jurnal pendapatan",
  );
  await deleteJurnal(idsOf(jurnal, "jurnal_id"));

  if (rcpIds.length) {
    must(await supabaseAdmin.from("receipt_allocations").delete().in("receipt_id", rcpIds), "hapus alokasi");
    must(await supabaseAdmin.from("cash_receipts").delete().in("receipt_id", rcpIds), "hapus kuitansi");
  }
  if (invIds.length) {
    must(await supabaseAdmin.from("ar_ledgers").delete().in("invoice_id", invIds), "hapus AR ledger");
    must(await supabaseAdmin.from("perhitungan_pajak").delete().in("id_invoice", invIds), "hapus pajak invoice");
    must(await supabaseAdmin.from("invoice_details").delete().in("invoice_id", invIds), "hapus detail invoice");
    must(await supabaseAdmin.from("invoice_delivery_orders").delete().in("invoice_id", invIds), "hapus link invoice-DO");
    must(await supabaseAdmin.from("invoices").delete().in("invoice_id", invIds), "hapus invoice");
  }
  if (doIds.length) {
    must(await supabaseAdmin.from("revenue_stock_movements").delete().in("do_id", doIds), "hapus mutasi stok");
    must(await supabaseAdmin.from("delivery_allocations").delete().in("do_id", doIds), "hapus alokasi armada");
    must(await supabaseAdmin.from("delivery_details").delete().in("do_id", doIds), "hapus detail DO");
    must(await supabaseAdmin.from("delivery_orders").delete().in("do_id", doIds), "hapus DO");
  }
  for (const table of ["stock_checks", "credit_approvals", "discount_authorizations", "sales_order_details"]) {
    must(await supabaseAdmin.from(table).delete().in("so_id", soIds), `hapus ${table}`);
  }
  must(await supabaseAdmin.from("sales_orders").delete().in("so_id", soIds), "hapus SO");
  must(await supabaseAdmin.from("customers").delete().like("customer_code", "CUST-DMY-%"), "hapus customer dummy");
}

async function hapusPengeluaran() {
  const fpbb = must(await supabaseAdmin.from("permintaan_bahan").select("permintaan_id").like("no_permintaan", "FPBB-%-DMY%"), "FPBB dummy");
  const fpbbIds = idsOf(fpbb, "permintaan_id");
  if (fpbbIds.length === 0) return;
  const pos = idsOf(must(await supabaseAdmin.from("pesanan_pembelian").select("po_id").in("permintaan_id", fpbbIds), "PO"), "po_id");
  const grs = idsOf(must(await supabaseAdmin.from("penerimaan_barang").select("penerimaan_id").in("po_id", pos), "GR"), "penerimaan_id");
  const fakturs = idsOf(must(await supabaseAdmin.from("faktur_pemasok").select("faktur_id").in("po_id", pos), "faktur"), "faktur_id");
  const utangs = idsOf(must(await supabaseAdmin.from("transaksi_utang").select("utang_id").in("po_id", pos), "utang"), "utang_id");
  const bayar = idsOf(must(await supabaseAdmin.from("pembayaran").select("pembayaran_id").like("no_pembayaran", "PAY-%-DMY%"), "pembayaran"), "pembayaran_id");
  const rfqs = idsOf(must(await supabaseAdmin.from("rfq").select("rfq_id").in("permintaan_id", fpbbIds), "rfq"), "rfq_id");
  const rfqPemasok = idsOf(must(await supabaseAdmin.from("rfq_pemasok").select("rfq_pemasok_id").in("rfq_id", rfqs), "rfq pemasok"), "rfq_pemasok_id");

  const jurnalUtang = idsOf(must(await supabaseAdmin.from("jurnal").select("jurnal_id").eq("jenis_sumber", "TRANSAKSI_UTANG").in("sumber_id", utangs), "jurnal utang"), "jurnal_id");
  const jurnalBayar = idsOf(must(await supabaseAdmin.from("jurnal").select("jurnal_id").eq("jenis_sumber", "PEMBAYARAN").in("sumber_id", bayar), "jurnal bayar"), "jurnal_id");
  await deleteJurnal([...jurnalUtang, ...jurnalBayar]);

  must(await supabaseAdmin.from("alokasi_pembayaran_utang").delete().in("utang_id", utangs), "hapus alokasi utang");
  must(await supabaseAdmin.from("pembayaran").delete().in("pembayaran_id", bayar), "hapus pembayaran");
  must(await supabaseAdmin.from("transaksi_utang").delete().in("utang_id", utangs), "hapus utang");
  must(await supabaseAdmin.from("detail_faktur_pemasok").delete().in("faktur_id", fakturs), "hapus detail faktur");
  must(await supabaseAdmin.from("faktur_pemasok").delete().in("faktur_id", fakturs), "hapus faktur");
  must(await supabaseAdmin.from("detail_penerimaan_barang").delete().in("penerimaan_id", grs), "hapus detail GR");
  must(await supabaseAdmin.from("penerimaan_barang").delete().in("penerimaan_id", grs), "hapus GR");
  must(await supabaseAdmin.from("detail_po").delete().in("po_id", pos), "hapus detail PO");
  must(await supabaseAdmin.from("pesanan_pembelian").delete().in("po_id", pos), "hapus PO");
  must(await supabaseAdmin.from("penawaran_rfq").delete().in("rfq_pemasok_id", rfqPemasok), "hapus penawaran");
  must(await supabaseAdmin.from("rfq_pemasok").delete().in("rfq_id", rfqs), "hapus rfq pemasok");
  must(await supabaseAdmin.from("rfq").delete().in("rfq_id", rfqs), "hapus rfq");
  must(await supabaseAdmin.from("detail_permintaan_bahan").delete().in("permintaan_id", fpbbIds), "hapus detail FPBB");
  must(await supabaseAdmin.from("permintaan_bahan").delete().in("permintaan_id", fpbbIds), "hapus FPBB");
  must(await supabaseAdmin.from("pemasok").delete().like("kode_pemasok", "PMS-DMY-%"), "hapus pemasok dummy");
}

async function hapusPenggajian() {
  const evals = must(
    await supabaseAdmin.from("evaluasi_kinerja").select("id_evaluasi, id_karyawan, periode_evaluasi").like("keterangan_evaluasi", `${DUMMY_EVAL_TAG}%`),
    "evaluasi dummy",
  ) as { id_evaluasi: number; id_karyawan: number; periode_evaluasi: string }[];
  if (evals.length === 0) return;
  const pay = must(
    await supabaseAdmin.from("penggajian").select("id_penggajian, id_karyawan, bulan_periode, tahun_periode").in("id_evaluasi", evals.map((e) => e.id_evaluasi)),
    "penggajian dummy",
  ) as { id_penggajian: number; id_karyawan: number; bulan_periode: number; tahun_periode: number }[];
  const payIds = pay.map((p) => p.id_penggajian);

  if (payIds.length) {
    const jurnal = idsOf(must(await supabaseAdmin.from("jurnal").select("jurnal_id").eq("siklus", "penggajian")
      .in("jenis_sumber", ["PENGGAJIAN_AKRUAL", "PENGGAJIAN_PEMBAYARAN"]).in("sumber_id", payIds), "jurnal gaji"), "jurnal_id");
    await deleteJurnal(jurnal);
    for (const table of ["laporan_penggajian", "jurnal_penggajian", "slip_gaji", "perhitungan_pajak", "tunjangan", "potongan"]) {
      must(await supabaseAdmin.from(table).delete().in("id_penggajian", payIds), `hapus ${table}`);
    }
    must(await supabaseAdmin.from("penggajian").delete().in("id_penggajian", payIds), "hapus penggajian");
  }
  for (const p of pay) {
    const start = `${p.tahun_periode}-${pad(p.bulan_periode)}-01`;
    const end = ymd(p.bulan_periode, lastDay(p.bulan_periode), p.tahun_periode);
    must(await supabaseAdmin.from("absensi").delete().eq("id_karyawan", p.id_karyawan).gte("tanggal", start).lte("tanggal", end), "hapus absensi");
    must(await supabaseAdmin.from("lembur").delete().eq("id_karyawan", p.id_karyawan).gte("tanggal", start).lte("tanggal", end), "hapus lembur");
  }
  // Tabel evaluasi_kinerja hanya bisa diubah lewat RPC (service role tidak punya hak DELETE),
  // jadi baris evaluasi dummy dihapus manual lewat SQL Editor Supabase.
  log(
    "Hapus evaluasi dummy lewat SQL Editor Supabase:\n" +
      "  delete from evaluasi_kinerja_log where id_evaluasi in (select id_evaluasi from evaluasi_kinerja where keterangan_evaluasi like '[DUMMY]%');\n" +
      "  delete from evaluasi_kinerja where keterangan_evaluasi like '[DUMMY]%';\n" +
      `  delete from karyawan k where tanggal_masuk = '${DUMMY_KARYAWAN_MASUK}' and nama_karyawan in (${DUMMY_KARYAWAN.map((d) => `'${d.nama_karyawan}'`).join(", ")}) and not exists (select 1 from penggajian p where p.id_karyawan = k.id_karyawan);`,
  );
}

// ─────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const siklusArg = args.find((a) => a.startsWith("--siklus="));
  const siklus = new Set((siklusArg?.split("=")[1] ?? "pendapatan,pengeluaran,penggajian").split(","));

  if (args.includes("--hapus")) {
    if (siklus.has("pendapatan")) await hapusPendapatan();
    if (siklus.has("pengeluaran")) await hapusPengeluaran();
    if (siklus.has("penggajian")) await hapusPenggajian();
    log("Data dummy dihapus.");
    return;
  }

  if (siklus.has("pendapatan")) await seedPendapatan();
  if (siklus.has("pengeluaran")) await seedPengeluaran();
  if (siklus.has("penggajian")) await seedPenggajian();
  log("\nSelesai.");
}

main().catch((error) => {
  console.error("GAGAL:", error instanceof Error ? error.message : error);
  if (error && typeof error === "object" && "details" in error) {
    console.error(JSON.stringify((error as { details: unknown }).details));
  }
  process.exit(1);
});
