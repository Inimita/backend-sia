import * as repository from "./penerimaan-barang.repository";

import {
  createPenerimaanSchema,
  listPenerimaanQuerySchema,
  penerimaanIdSchema,
  processQcSchema,
} from "./penerimaan-barang.schema";

import type {
  CreatePenerimaanInput,
  DetailPenerimaanInsert,
  ListPenerimaanOptions,
  ProcessQcInput,
} from "./penerimaan-barang.types";

const ONE_HUNDRED = BigInt(100);
const ZERO = BigInt(0);
const MAX_QUANTITY_CENTS = BigInt("999999999999999");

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

function toCents(value: number | string): bigint {
  const text = String(value);

  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
    throw new Error("Format jumlah tidak valid");
  }

  const [integerPart, decimalPart = ""] = text.split(".");

  return (
    BigInt(integerPart) * ONE_HUNDRED +
    BigInt(decimalPart.padEnd(2, "0"))
  );
}

function fromCents(value: bigint): string {
  if (value < ZERO || value > MAX_QUANTITY_CENTS) {
    throw new Error("Jumlah melebihi batas NUMERIC(15,2)");
  }

  const integerPart = value / ONE_HUNDRED;
  const decimalPart = String(value % ONE_HUNDRED).padStart(2, "0");

  return `${integerPart.toString()}.${decimalPart}`;
}

function sumQuantities(
  values: Array<number | string | null>,
): bigint {
  return values.reduce(
    (total, value) => total + toCents(value ?? "0"),
    ZERO,
  );
}

export async function listPenerimaan(rawQuery: unknown = {}) {
  const options = listPenerimaanQuerySchema.parse(rawQuery);

  return repository.findAll(
    options as ListPenerimaanOptions,
  );
}

export async function getPenerimaanById(rawId: unknown) {
  const id = penerimaanIdSchema.parse(rawId);

  const header = await repository.findById(id);

  if (!header) {
    throw new Error("Penerimaan barang tidak ditemukan");
  }

  const details = await repository.findDetails(id);

  const materials = await repository.findMaterials(
    details.map((detail) => detail.bahan_id),
  );
  const users = await repository.findUsersByIds(
  header.qc_oleh !== null ? [header.qc_oleh] : [],
);

const qcUser = users.find(
  (user) => user.id_user === header.qc_oleh,
) ?? null;

  const materialById = new Map(
    materials.map((material) => [material.bahan_id, material]),
  );

  return {
  ...header,
  qc_user: qcUser,
  details: details.map((detail) => ({
    ...detail,
    bahan: materialById.get(detail.bahan_id) ?? null,
  })),
};
}

/**
 * Mencatat penerimaan fisik barang.
 *
 * Mendukung penerimaan sebagian (partial receipt).
 * Jumlah kumulatif yang diterima tidak boleh melampaui PO.
 * Stok belum ditambahkan pada tahap ini karena barang
 * masih harus melewati pemeriksaan QC.
 */
export async function createPenerimaan(
  rawInput: unknown,
  actorId: number,
) {
  const validatedActorId = requireActorId(actorId);

  const input = createPenerimaanSchema.parse(
    rawInput,
  ) as CreatePenerimaanInput;

  const po = await repository.findPo(input.po_id);

  if (!po) {
    throw new Error("Pesanan pembelian tidak ditemukan");
  }

  if (po.status_persetujuan !== "Disetujui") {
    throw new Error(
      "Barang hanya dapat diterima dari PO yang sudah disetujui",
    );
  }

  if (!po.tanggal_dikirim) {
    throw new Error(
      "PO belum tercatat dikirim kepada pemasok",
    );
  }

  const poDetails = await repository.findPoDetails(input.po_id);

  if (poDetails.length === 0) {
    throw new Error("PO tidak memiliki detail barang");
  }

  const previousReceipts =
    await repository.findPreviousReceiptDetails(input.po_id);

  const orderedByMaterial = new Map<number, bigint>();

  for (const detail of poDetails) {
    const current =
      orderedByMaterial.get(detail.bahan_id) ?? ZERO;

    orderedByMaterial.set(
      detail.bahan_id,
      current + toCents(detail.jumlah),
    );
  }

  const receivedByMaterial = new Map<number, bigint>();

  for (const detail of previousReceipts) {
    const current =
      receivedByMaterial.get(detail.bahan_id) ?? ZERO;

    receivedByMaterial.set(
      detail.bahan_id,
      current + toCents(detail.jumlah_diterima ?? "0"),
    );
  }

  const inputByMaterial = new Map(
    input.details.map((detail) => [
      detail.bahan_id,
      toCents(detail.jumlah_diterima),
    ]),
  );

  const poMaterialIds = new Set(
    poDetails.map((detail) => detail.bahan_id),
  );

  for (const item of input.details) {
    if (!poMaterialIds.has(item.bahan_id)) {
      throw new Error(
        `Bahan ${item.bahan_id} tidak terdapat dalam PO`,
      );
    }

    const ordered = orderedByMaterial.get(item.bahan_id) ?? ZERO;
    const previouslyReceived =
      receivedByMaterial.get(item.bahan_id) ?? ZERO;

    const newlyReceived = inputByMaterial.get(item.bahan_id) ?? ZERO;

    if (previouslyReceived + newlyReceived > ordered) {
      throw new Error(
        `Jumlah penerimaan bahan ${item.bahan_id} melampaui jumlah yang dipesan`,
      );
    }
  }

  const materials = await repository.findMaterials(
    input.details.map((detail) => detail.bahan_id),
  );

  if (materials.length !== input.details.length) {
    throw new Error(
      "Satu atau lebih bahan pada PO tidak ditemukan",
    );
  }

  const poQuantityByMaterial = new Map<number, bigint>();

  for (const detail of poDetails) {
    const current =
      poQuantityByMaterial.get(detail.bahan_id) ?? ZERO;

    poQuantityByMaterial.set(
      detail.bahan_id,
      current + toCents(detail.jumlah),
    );
  }

  const detailRows: DetailPenerimaanInsert[] =
    input.details.map((item) => ({
      penerimaan_id: 0,
      bahan_id: item.bahan_id,
      jumlah_dipesan: fromCents(
        poQuantityByMaterial.get(item.bahan_id) ?? ZERO,
      ),
      jumlah_diterima: fromCents(
        toCents(item.jumlah_diterima),
      ),
      jumlah_lolos: null,
      jumlah_ditolak: null,
      nomor_batch: item.nomor_batch?.trim() || null,
      lokasi_penyimpanan: item.lokasi_penyimpanan?.trim() || null,
    }));

const header = await repository.createHeader(
  input.po_id,
  validatedActorId,
  input.tanggal_penerimaan ??
    repository.getTodayJakarta(),
  input.nomor_surat_jalan?.trim() || null,
  input.catatan_selisih ?? null,
);

  try {
    await repository.createDetails(
      detailRows.map((detail) => ({
        ...detail,
        penerimaan_id: header.penerimaan_id,
      })),
    );
  } catch (error) {
    try {
      await repository.deleteHeader(header.penerimaan_id);
    } catch {
      throw new Error(
        `Detail penerimaan gagal disimpan dan header ${header.penerimaan_id} gagal dibersihkan. Periksa data sebelum mengulangi proses.`,
      );
    }

    throw error;
  }

  return getPenerimaanById(header.penerimaan_id);
}

/**
 * Melakukan pemeriksaan kualitas.
 *
 * Setiap detail wajib memenuhi:
 * jumlah_lolos + jumlah_ditolak = jumlah_diterima.
 *
 * Hanya jumlah_lolos yang ditambahkan ke stok bahan.
 */
export async function processQc(
  rawId: unknown,
  rawInput: unknown,
  actorId: number,
) {
  const id = penerimaanIdSchema.parse(rawId);
  const validatedActorId = requireActorId(actorId);

  const input = processQcSchema.parse(
    rawInput,
  ) as ProcessQcInput;

  const header = await repository.findById(id);

  if (!header) {
    throw new Error("Penerimaan barang tidak ditemukan");
  }

  if (header.status_qc !== "Menunggu QC") {
    throw new Error(
      "Penerimaan ini tidak berada dalam status Menunggu QC",
    );
  }

  const existingDetails = await repository.findDetails(id);

  if (existingDetails.length === 0) {
    throw new Error("Penerimaan tidak memiliki detail barang");
  }

  if (input.details.length !== existingDetails.length) {
    throw new Error(
      "Semua detail penerimaan harus diperiksa dalam satu proses QC",
    );
  }

  const existingById = new Map(
    existingDetails.map((detail) => [
      detail.detail_penerimaan_id,
      detail,
    ]),
  );

  const qcUpdates = input.details.map((item) => {
    const existing = existingById.get(
      item.detail_penerimaan_id,
    );

    if (!existing) {
      throw new Error(
        `Detail ${item.detail_penerimaan_id} bukan bagian dari penerimaan ini`,
      );
    }

    if (
      existing.jumlah_lolos !== null ||
      existing.jumlah_ditolak !== null
    ) {
      throw new Error(
        `Detail ${item.detail_penerimaan_id} sudah pernah diperiksa`,
      );
    }

    const received = toCents(
      existing.jumlah_diterima ?? "0",
    );

    const accepted = toCents(item.jumlah_lolos);
    const rejected = toCents(item.jumlah_ditolak);

    if (accepted + rejected !== received) {
      throw new Error(
        `Jumlah lolos dan ditolak pada detail ${item.detail_penerimaan_id} harus sama dengan jumlah diterima`,
      );
    }

    return {
      detail_penerimaan_id: item.detail_penerimaan_id,
      bahan_id: existing.bahan_id,
      jumlah_lolos: fromCents(accepted),
      jumlah_ditolak: fromCents(rejected),
      acceptedCents: accepted,
      rejectedCents: rejected,
    };
  });

  const hasAccepted = qcUpdates.some(
    (item) => item.acceptedCents > ZERO,
  );

  const hasRejected = qcUpdates.some(
    (item) => item.rejectedCents > ZERO,
  );

  const nextStatus = hasAccepted
    ? hasRejected
      ? "Sebagian Lolos"
      : "Lolos"
    : "Ditolak";

  const materials = await repository.findMaterials(
    [...new Set(qcUpdates.map((item) => item.bahan_id))],
  );

  if (materials.length !== new Set(qcUpdates.map((item) => item.bahan_id)).size) {
    throw new Error("Data bahan untuk proses QC tidak lengkap");
  }

  const materialById = new Map(
    materials.map((material) => [material.bahan_id, material]),
  );

  const stockChanges: Array<{
    bahan_id: number;
    oldStock: string;
    newStock: string;
  }> = [];

  for (const item of qcUpdates) {
    if (item.acceptedCents === ZERO) {
      continue;
    }

    const material = materialById.get(item.bahan_id);

    if (!material) {
      throw new Error(`Bahan ${item.bahan_id} tidak ditemukan`);
    }

    const oldStock = toCents(material.stok_saat_ini ?? "0");
    const newStock = oldStock + item.acceptedCents;

    if (newStock > MAX_QUANTITY_CENTS) {
      throw new Error(
        `Stok bahan ${item.bahan_id} akan melampaui batas NUMERIC(15,2)`,
      );
    }

    stockChanges.push({
      bahan_id: item.bahan_id,
      oldStock: fromCents(oldStock),
      newStock: fromCents(newStock),
    });

    // Satu penerimaan dapat berisi satu bahan hanya sekali.
    materialById.set(item.bahan_id, {
      ...material,
      stok_saat_ini: fromCents(newStock),
    });
  }

  const appliedStockChanges: typeof stockChanges = [];

  try {
    for (const change of stockChanges) {
      const applied = await repository.compareAndSetStock(
        change.bahan_id,
        change.oldStock,
        change.newStock,
      );

      if (!applied) {
        throw new Error(
          `Stok bahan ${change.bahan_id} berubah saat proses QC. Ulangi setelah memeriksa stok terbaru.`,
        );
      }

      appliedStockChanges.push(change);
    }

    await repository.updateQcDetails(
      id,
      qcUpdates.map((item) => ({
        detail_penerimaan_id: item.detail_penerimaan_id,
        jumlah_lolos: item.jumlah_lolos,
        jumlah_ditolak: item.jumlah_ditolak,
      })),
    );

    const updatedHeader = await repository.updateQcHeader(
      id,
      validatedActorId,
      nextStatus,
      input.catatan_selisih ?? header.catatan_selisih,
    );

    if (!updatedHeader) {
      throw new Error(
        "Status QC berubah atau sudah diproses oleh pengguna lain",
      );
    }
  } catch (error) {
    const rollbackResults = await Promise.allSettled(
      appliedStockChanges.map((change) =>
        repository.compareAndSetStock(
          change.bahan_id,
          change.newStock,
          change.oldStock,
        ),
      ),
    );

    const rollbackSucceeded = rollbackResults.every(
      (result) =>
        result.status === "fulfilled" && result.value === true,
    );

    if (!rollbackSucceeded) {
      throw new Error(
        "Proses QC gagal dan sebagian perubahan stok tidak berhasil dikembalikan. Periksa stok bahan dan detail penerimaan sebelum mengulangi proses.",
      );
    }

    throw error;
  }

  return getPenerimaanById(id);
}