import * as repository from "./pesanan-pembelian.repository";

import {
  approvalSchema,
  createPoSchema,
  listPoQuerySchema,
  poIdSchema,
  resubmitPoSchema,
} from "./pesanan-pembelian.schema";

import type {
  ApprovalInput,
  ApprovalLogInsert,
  CreatePoInput,
  ListPoOptions,
  PoDetailInsert,
  ResubmitPoInput,
} from "./pesanan-pembelian.types";

const MAX_NUMERIC_18_2_CENTS = BigInt(
  "999999999999999999",
);

const MAX_NUMERIC_15_2_CENTS = BigInt(
  "999999999999999",
);

const ONE_HUNDRED = BigInt(100);
const FIFTY = BigInt(50);
const ZERO = BigInt(0);

function requireActorId(actorId: number): number {
  if (
    !Number.isSafeInteger(actorId) ||
    actorId <= 0 ||
    actorId > 2147483647
  ) {
    throw new Error("Identitas pengguna tidak valid");
  }

  return actorId;
}

function getJakartaDate(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );

  return `${values.year}-${values.month}-${values.day}`;
}

/**
 * Mengubah angka desimal menjadi satuan sen secara eksak.
 * Tidak menggunakan operasi floating point untuk perkalian uang.
 */
function toCents(value: number | string): bigint {
  const text = String(value);

  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
    throw new Error("Format nilai desimal tidak valid");
  }

  const [integerPart, decimalPart = ""] = text.split(".");

  const cents =
    BigInt(integerPart) * ONE_HUNDRED +
    BigInt(decimalPart.padEnd(2, "0"));

  return cents;
}

/**
 * Mengubah satuan sen menjadi string desimal database.
 */
function fromCents(value: bigint): string {
  if (value < ZERO) {
    throw new Error("Nilai tidak boleh negatif");
  }

  const integerPart = value / ONE_HUNDRED;
  const decimalPart = String(value % ONE_HUNDRED).padStart(2, "0");

  return `${integerPart.toString()}.${decimalPart}`;
}

function assertMoneyRange(value: bigint): void {
  if (
    value < ZERO ||
    value > MAX_NUMERIC_18_2_CENTS
  ) {
    throw new Error(
      "Nilai uang melebihi batas kolom NUMERIC(18,2)",
    );
  }
}

function assertQuantityRange(value: bigint): void {
  if (
    value <= ZERO ||
    value > MAX_NUMERIC_15_2_CENTS
  ) {
    throw new Error(
      "Jumlah bahan melebihi batas kolom NUMERIC(15,2)",
    );
  }
}

/**
 * Menghitung subtotal, pajak, dan total PO.
 *
 * Pembulatan baris menggunakan pembulatan setengah ke atas
 * pada dua angka desimal.
 */
function calculateTotals(input: CreatePoInput) {
  let subtotalCents = ZERO;

  const details: PoDetailInsert[] = input.items.map((item) => {
    const quantityCents = toCents(item.jumlah);
    const priceCents = toCents(item.harga_satuan);

    assertQuantityRange(quantityCents);
    assertMoneyRange(priceCents);

    const lineTotalCents =
      (
        quantityCents * priceCents + FIFTY
      ) / ONE_HUNDRED;

    assertMoneyRange(lineTotalCents);

    subtotalCents += lineTotalCents;
    assertMoneyRange(subtotalCents);

    return {
      po_id: 0,
      bahan_id: item.bahan_id,
      jumlah: fromCents(quantityCents),
      harga_satuan: fromCents(priceCents),
      total_baris: fromCents(lineTotalCents),
    };
  });

  const taxCents = toCents(input.jumlah_pajak ?? 0);

  assertMoneyRange(taxCents);

  const totalCents = subtotalCents + taxCents;

  assertMoneyRange(totalCents);

  return {
    subtotal: fromCents(subtotalCents),
    jumlah_pajak: fromCents(taxCents),
    jumlah_total: fromCents(totalCents),
    details,
  };
}

/**
 * Mengambil daftar PO.
 */
export async function listPo(rawQuery: unknown = {}) {
  const options = listPoQuerySchema.parse(rawQuery);

  return repository.findAll(
    options as ListPoOptions,
  );
}

/**
 * Mengambil PO beserta detail dan riwayat persetujuan.
 */
export async function getPo(rawId: unknown) {
  const id = poIdSchema.parse(rawId);

  const po = await repository.findById(id);

  if (!po) {
    throw new Error("Pesanan pembelian tidak ditemukan");
  }

  const [details, approvalLogs] = await Promise.all([
    repository.findDetailsByPoId(id),
    repository.findApprovalLogs(id),
  ]);

  return {
    ...po,
    details,
    approval_logs: approvalLogs,
  };
}

/**
 * Membuat PO berdasarkan FPBB terverifikasi
 * dan RFQ yang sudah dipilih.
 */
export async function createPo(
  rawInput: unknown,
  actorId: number,
) {
  const validatedActorId = requireActorId(actorId);

  const input = createPoSchema.parse(
    rawInput,
  ) as CreatePoInput;

  const poDate = input.tanggal_po ?? getJakartaDate();

  const [request, rfq, requestDetails] = await Promise.all([
    repository.findPermintaan(input.permintaan_id),
    repository.findRfq(input.rfq_id),
    repository.findRequestDetails(input.permintaan_id),
  ]);

  if (!request) {
    throw new Error("Permintaan bahan tidak ditemukan");
  }

  if (request.status !== "Terverifikasi") {
    throw new Error(
      "PO hanya dapat dibuat dari FPBB berstatus Terverifikasi",
    );
  }

  if (!rfq) {
    throw new Error("RFQ tidak ditemukan");
  }

  if (rfq.permintaan_id !== input.permintaan_id) {
    throw new Error(
      "RFQ tidak terhubung dengan FPBB yang dipilih",
    );
  }

  if (
    rfq.status !== "Dipilih" ||
    rfq.status_pemilihan !== "Terpilih"
  ) {
    throw new Error(
      "PO hanya dapat dibuat dari RFQ yang sudah dipilih",
    );
  }

  if (
    rfq.berlaku_sampai &&
    rfq.berlaku_sampai < poDate
  ) {
    throw new Error(
      "Masa berlaku penawaran RFQ sudah berakhir",
    );
  }

  if (requestDetails.length === 0) {
    throw new Error(
      "Detail permintaan bahan tidak ditemukan",
    );
  }

  const existingPo = await repository.findExistingPoByRfq(
    input.rfq_id,
  );

  if (existingPo) {
    throw new Error(
      "PO untuk RFQ ini sudah pernah dibuat",
    );
  }

  /**
   * Jumlah yang dapat dibeli berasal dari jumlah_dibeli.
   * Nilai NULL dianggap nol, bukan jumlah permintaan awal.
   */
  const permittedQuantity = new Map<number, bigint>();

  for (const row of requestDetails) {
    const quantity = toCents(row.jumlah_dibeli ?? "0");

    const current =
      permittedQuantity.get(row.bahan_id) ?? ZERO;

    permittedQuantity.set(
      row.bahan_id,
      current + quantity,
    );
  }

  for (const item of input.items) {
    const requestedQuantity = toCents(item.jumlah);
    const maximumQuantity = permittedQuantity.get(item.bahan_id);

    if (maximumQuantity === undefined) {
      throw new Error(
        `Bahan dengan ID ${item.bahan_id} tidak terdapat dalam FPBB`,
      );
    }

    if (requestedQuantity > maximumQuantity) {
      throw new Error(
        `Jumlah bahan ${item.bahan_id} melebihi jumlah yang perlu dibeli`,
      );
    }
  }

  const totals = calculateTotals(input);

  const header = await repository.createHeader({
    permintaan_id: input.permintaan_id,
    rfq_id: input.rfq_id,
    pemasok_id: rfq.pemasok_id,
    dibuat_oleh: validatedActorId,
    tanggal_po: poDate,
    tanggal_pengiriman: input.tanggal_pengiriman ?? null,
    alamat_pengiriman: input.alamat_pengiriman ?? null,
    termin_pembayaran: input.termin_pembayaran ?? null,
    subtotal: totals.subtotal,
    jumlah_pajak: totals.jumlah_pajak,
    jumlah_total: totals.jumlah_total,
    status_persetujuan: "Menunggu Persetujuan",
    alasan_darurat: input.alasan_darurat ?? null,
  });

  const detailRows = totals.details.map((detail) => ({
    ...detail,
    po_id: header.po_id,
  }));

  try {
    await repository.createDetails(detailRows);
  } catch (error) {
    try {
      await repository.deleteHeader(header.po_id);
    } catch {
      throw new Error(
        `Detail PO gagal disimpan dan header PO ${header.po_id} juga gagal dibersihkan. Perlu pemeriksaan data.`,
      );
    }

    throw error;
  }

  return getPo(header.po_id);
}

/**
 * Menyetujui atau menolak PO.
 *
 * Pembuat PO tidak boleh memutuskan PO miliknya sendiri.
 * Hak kewenangan approver harus diperiksa pada lapisan API.
 */
export async function decidePo(
  rawId: unknown,
  rawInput: unknown,
  actorId: number,
) {
  const validatedActorId = requireActorId(actorId);
  const id = poIdSchema.parse(rawId);

  const input = approvalSchema.parse(
    rawInput,
  ) as ApprovalInput;

  const current = await repository.findApprovalState(id);

  if (!current) {
    throw new Error("Pesanan pembelian tidak ditemukan");
  }

  if (current.dibuat_oleh === validatedActorId) {
    throw new Error(
      "Pembuat PO tidak boleh menyetujui atau menolak PO sendiri",
    );
  }

  if (current.status_persetujuan !== "Menunggu Persetujuan") {
    throw new Error(
      "PO tidak berada dalam status Menunggu Persetujuan",
    );
  }

  const approvalLog: ApprovalLogInsert = {
    po_id: id,
    jenis_dokumen: "PO",
    dokumen_id: id,
    penyetuju_id: validatedActorId,
    tingkat_persetujuan: input.tingkat_persetujuan ?? null,
    keputusan: input.keputusan,
    alasan: input.alasan,
    tanggal_keputusan: new Date().toISOString(),
  };

  const insertedLog = await repository.insertApprovalLog(
    approvalLog,
  );

  const nextStatus =
  input.keputusan === "Disetujui"
    ? "Disetujui"
    : "Perlu Revisi";

  try {
    const updated = await repository.updateApprovalStatus(
      id,
      "Menunggu Persetujuan",
      nextStatus,
    );

    if (!updated) {
      throw new Error(
        "Status PO telah berubah atau sudah diproses oleh pengguna lain",
      );
    }
  } catch (error) {
    try {
      await repository.deleteApprovalLog(
        insertedLog.persetujuan_id,
      );
    } catch {
      throw new Error(
        "Perubahan status PO gagal dan log persetujuan gagal dibersihkan. Perlu pemeriksaan data.",
      );
    }

    throw error;
  }

  return getPo(id);
}


/**
 * Mengajukan ulang PO yang sebelumnya dikembalikan untuk revisi.
 * Hanya pembuat PO yang boleh mengajukan ulang.
 */
export async function resubmitPo(
  rawId: unknown,
  rawInput: unknown,
  actorId: number,
) {
  const validatedActorId = requireActorId(actorId);
  const id = poIdSchema.parse(rawId);

  const input = resubmitPoSchema.parse(
    rawInput,
  ) as ResubmitPoInput;

  const current = await repository.findApprovalState(id);

  if (!current) {
    throw new Error("Pesanan pembelian tidak ditemukan");
  }

  if (current.dibuat_oleh !== validatedActorId) {
    throw new Error(
      "Hanya pembuat PO yang boleh mengajukan ulang",
    );
  }

  if (current.status_persetujuan !== "Perlu Revisi") {
    throw new Error(
      "PO tidak berada dalam status Perlu Revisi",
    );
  }

  const approvalLog: ApprovalLogInsert = {
    po_id: id,
    jenis_dokumen: "PO",
    dokumen_id: id,
    penyetuju_id: validatedActorId,
    tingkat_persetujuan: "Pengajuan Ulang",
    keputusan: "Diajukan Ulang",
    alasan: input.alasan,
    tanggal_keputusan: new Date().toISOString(),
  };

  const insertedLog = await repository.insertApprovalLog(
    approvalLog,
  );

  try {
    const updated = await repository.updateApprovalStatus(
      id,
      "Perlu Revisi",
      "Menunggu Persetujuan",
    );

    if (!updated) {
      throw new Error(
        "Status PO telah berubah atau sudah diproses pengguna lain",
      );
    }
  } catch (error) {
    try {
      await repository.deleteApprovalLog(
        insertedLog.persetujuan_id,
      );
    } catch {
      throw new Error(
        "Pengajuan ulang gagal dan log persetujuan gagal dibersihkan. Perlu pemeriksaan data.",
      );
    }

    throw error;
  }

  return getPo(id);
}


/**
 * Mencatat bahwa PO yang sudah disetujui telah dikirim.
 *
 * Fungsi ini hanya mencatat tanggal pengiriman pada database.
 * Pengiriman email atau dokumen kepada pemasok belum dilakukan.
 */
export async function markPoAsSent(rawId: unknown) {
  const id = poIdSchema.parse(rawId);

  const existing = await repository.findById(id);

  if (!existing) {
    throw new Error("Pesanan pembelian tidak ditemukan");
  }

  if (existing.status_persetujuan !== "Disetujui") {
    throw new Error(
      "PO hanya dapat dikirim setelah disetujui",
    );
  }

  if (existing.tanggal_dikirim !== null) {
    throw new Error("PO sudah pernah dicatat dikirim");
  }

  const updated = await repository.markAsSent(
    id,
    getJakartaDate(),
  );

  if (!updated) {
    throw new Error(
      "PO gagal dicatat sebagai terkirim karena statusnya berubah",
    );
  }

  return getPo(id);
}