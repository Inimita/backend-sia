import * as repository from "./batches.repository";
import {
  assertProductionJournalMappingConfigured,
  createAutomaticDraftJurnalProduksi,
} from "../akuntansi/jurnal.service";
import {
  createBatchSchema,
  recordHasilSchema,
  qcActionSchema,
  storageConfirmSchema,
  hppReviewSchema,
  hppCostsSchema,
} from "./batches.schema";

export async function getAllBatches() {
  return repository.findAll();
}

export async function getBatchById(id: number) {
  const data = await repository.findById(id);
  if (!data) throw new Error("Batch tidak ditemukan");
  return data;
}

export async function createBatch(input: unknown) {
  const validated = createBatchSchema.parse(input);
  return repository.create(validated);
}

export async function deleteBatch(id: number) {
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Batch tidak ditemukan");
  return repository.remove(id);
}

// ── WORKFLOW ACTIONS ──────────────────────────────────────

export async function recordHasil(id: number, input: unknown) {
  const validated = recordHasilSchema.parse(input);
  const existing = await repository.findById(id);

  if (!existing) {
    throw new Error("Batch tidak ditemukan");
  }

  if (existing.status_mutu !== "Dalam Proses") {
    throw new Error("Batch tidak dalam status Dalam Proses");
  }

  const updated = await repository.updateProductionResult(
    id,
    validated.actual_qty,
    validated.reject_qty,
  );

  const processNote = [
    validated.process_note ?? "Proses UHT & pengemasan selesai.",
    `Hasil produksi baik: ${validated.actual_qty}`,
    `Jumlah reject: ${validated.reject_qty}`,
  ].join(" | ");

  await repository.createQc({
    id_batch: id,
    jenis_pemeriksaan: "Hasil Produksi",
    tanggal_pemeriksaan: new Date().toISOString().split("T")[0],
    hasil: processNote,
    status: "Menunggu QC",
  });

  return updated;
}

export async function processQc(
  id: number,
  input: unknown,
  actorId: number,
) {
  const validated = qcActionSchema.parse(input);
  const existing = await repository.findById(id);

  if (!existing) {
    throw new Error("Batch tidak ditemukan");
  }

  if (
    validated.action === "rilis" &&
    existing.status_mutu === "Dirilis QC"
  ) {
    const journal = hasApprovedHpp(existing)
      ? await createBatchCompletionJournal(existing, actorId)
      : null;
    return {
      ...(await repository.findById(id)),
      jurnal_otomatis: journal,
    };
  }

  if (existing.status_mutu !== "Menunggu QC") {
    throw new Error("Batch tidak dalam status Menunggu QC");
  }

  // LANGKAH 1: Tinjau hasil uji QC.
  if (validated.action === "review") {
    const qcNote = validated.qc_note?.trim();

    if (!qcNote) {
      throw new Error("Catatan hasil tinjauan QC wajib diisi");
    }

    await repository.updateQcReview(id, qcNote);

    return repository.findById(id);
  }

  // LANGKAH 2A: Rilis batch oleh QC.
  // Rilis QC tidak menunggu HPP: di UI, HPP dihitung setelah batch dirilis.
  // Jurnal penyelesaian dibuat sekarang bila HPP sudah disahkan, atau nanti
  // otomatis saat HPP disahkan (lihat reviewHpp).
  if (validated.action === "rilis") {
    await repository.update(id, {
      status_mutu: "Dirilis QC",
    });

    await repository.updateQcStatus(id, "Dirilis QC");

    const released = await repository.findById(id);
    const journal = hasApprovedHpp(released)
      ? await createBatchCompletionJournal(released, actorId)
      : null;
    return {
      ...released,
      jurnal_otomatis: journal,
    };
  }

  // LANGKAH 2B: Tahan batch oleh QC.
  if (!validated.hold_reason?.trim()) {
    throw new Error("Alasan penahanan wajib diisi");
  }

  await repository.update(id, {
    status_mutu: "Ditahan",
  });

  await repository.createQc({
    id_batch: id,
    jenis_pemeriksaan: "QC Hold",
    tanggal_pemeriksaan: new Date().toISOString().split("T")[0],
    hasil: validated.hold_reason.trim(),
    status: "Ditahan",
  });

  return repository.findById(id);
}

export async function confirmStorage(id: number, input: unknown) {
  const validated = storageConfirmSchema.parse(input);
  const existing = await repository.findById(id);

  if (!existing) {
    throw new Error("Batch tidak ditemukan");
  }

  if (existing.status_mutu !== "Dirilis QC") {
    throw new Error("Batch belum dirilis QC");
  }

  if (!existing.actual_quantity || existing.actual_quantity <= 0) {
    throw new Error("Jumlah hasil produksi batch belum tersedia");
  }

  await repository.upsertStorage({
    id_batch: id,
    lokasi_rak: validated.asrs_location,
    tanggal_simpan: new Date().toISOString().split("T")[0],
    jumlah_tersimpan: existing.actual_quantity,
  });

  await repository.update(id, {
    status_mutu: "Dirilis QC",
  });

  return repository.findById(id);
}

// Tarif standar biaya konversi terhadap biaya bahan baku (dari data historis
// Ultrajaya): TKL ≈ 20,83% dan BOP ≈ 18,06% dari biaya bahan.
const TKL_RATE = 5 / 24;
const BOP_RATE = 13 / 72;

type RelationValue = Record<string, unknown> | Record<string, unknown>[] | null | undefined;
function relation(value: unknown): Record<string, unknown> | null {
  const v = value as RelationValue;
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}
function relations(value: unknown): Record<string, unknown>[] {
  const v = value as RelationValue;
  if (Array.isArray(v)) return v;
  return v ? [v] : [];
}

/**
 * HPP otomatis: biaya bahan = Σ (kebutuhan BOM per unit × hasil produksi ×
 * harga standar bahan); TKL dan BOP mengikuti tarif standar di atas.
 */
export async function estimateHppCosts(id: number) {
  const row = await repository.findBomCostLines(id);
  if (!row) throw new Error("Batch tidak ditemukan");
  const qty = Number(row.actual_quantity ?? 0);
  if (!qty || qty <= 0) {
    throw new Error("Hasil produksi batch harus dicatat sebelum HPP dihitung");
  }

  const order = relation(row.production_order);
  const rencana = relation(order?.rencana_produksi);
  const bom = relation(rencana?.bom);
  const lines = relations(bom?.detail_bom);
  if (lines.length === 0) {
    throw new Error("BOM batch belum memiliki rincian bahan, HPP tidak dapat dihitung otomatis");
  }

  const bahanIds = lines
    .map((line) => Number(relation(line.bahan)?.bahan_id))
    .filter((value) => Number.isFinite(value));
  const fallbackPrices = await repository.findLatestPurchasePrices(bahanIds);

  const rincian = lines.map((line) => {
    const bahan = relation(line.bahan) ?? {};
    const bahanId = Number(bahan.bahan_id);
    const perUnit = Number(line.jumlah_kebutuhan ?? 0);
    const standar = Number(bahan.harga_standar ?? 0);
    const harga = standar > 0 ? standar : (fallbackPrices.get(bahanId) ?? 0);
    const kebutuhan = perUnit * qty;
    return {
      bahan_id: bahanId,
      kode_bahan: String(bahan.kode_bahan ?? ""),
      nama_bahan: String(bahan.nama_bahan ?? ""),
      satuan: String(line.satuan ?? bahan.satuan ?? ""),
      kebutuhan,
      harga_satuan: harga,
      biaya: Math.round(kebutuhan * harga),
    };
  });

  const material_cost = rincian.reduce((sum, item) => sum + item.biaya, 0);
  if (material_cost <= 0) {
    throw new Error("Harga standar bahan belum diisi, HPP tidak dapat dihitung otomatis");
  }
  const labor_cost = Math.round(material_cost * TKL_RATE);
  const overhead_cost = Math.round(material_cost * BOP_RATE);
  const total = material_cost + labor_cost + overhead_cost;

  return {
    id_batch: id,
    actual_quantity: qty,
    material_cost,
    labor_cost,
    overhead_cost,
    total_biaya_produksi: total,
    hpp_per_unit: Math.round(total / qty),
    rincian_bahan: rincian,
  };
}

export async function saveHppCosts(id: number, input: unknown) {
  // { auto: true } → hitung komponen biaya otomatis dari BOM.
  if (
    input &&
    typeof input === "object" &&
    (input as Record<string, unknown>).auto === true
  ) {
    const estimate = await estimateHppCosts(id);
    await repository.upsertBiaya({
      id_batch: id,
      biaya_bahan_baku: estimate.material_cost,
      biaya_tkl: estimate.labor_cost,
      biaya_bop: estimate.overhead_cost,
    });
    return repository.findById(id);
  }

  const validated = hppCostsSchema.parse(input);
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Batch tidak ditemukan");
  if (!existing.actual_quantity || existing.actual_quantity <= 0) {
    throw new Error(
      "Hasil produksi batch harus dicatat sebelum biaya HPP diinput",
    );
  }

  await repository.upsertBiaya({
    id_batch: id,
    biaya_bahan_baku: validated.material_cost,
    biaya_tkl: validated.labor_cost,
    biaya_bop: validated.overhead_cost,
  });

  return repository.findById(id);
}

export async function reviewHpp(
  id: number,
  input: unknown,
  actorId: number,
) {
  const validated = hppReviewSchema.parse(input);
  const existing = await repository.findById(id);

  if (!existing) {
    throw new Error("Batch tidak ditemukan");
  }

  const biayaArr = Array.isArray(existing.biaya_produksi)
    ? existing.biaya_produksi
    : existing.biaya_produksi
      ? [existing.biaya_produksi]
      : [];

  let biayaRecord = biayaArr[0];
  if (!biayaRecord) {
    // HPP otomatis: bila Finance belum mengisi biaya, hitung dari BOM.
    const estimate = await estimateHppCosts(id);
    await repository.upsertBiaya({
      id_batch: id,
      biaya_bahan_baku: estimate.material_cost,
      biaya_tkl: estimate.labor_cost,
      biaya_bop: estimate.overhead_cost,
    });
    biayaRecord = {
      biaya_bahan_baku: estimate.material_cost,
      biaya_tkl: estimate.labor_cost,
      biaya_bop: estimate.overhead_cost,
    };
  }

  const total =
    (biayaRecord.biaya_bahan_baku ?? 0) +
    (biayaRecord.biaya_tkl ?? 0) +
    (biayaRecord.biaya_bop ?? 0);

  if (total <= 0) {
    throw new Error("Total biaya produksi harus lebih dari nol");
  }

  const qty = existing.actual_quantity;

  if (!qty || qty <= 0) {
    throw new Error(
      "Jumlah hasil produksi batch belum dicatat. Catat hasil produksi terlebih dahulu.",
    );
  }

  const hppPerUnit = Math.round(total / qty);

  const costJournalSources = [
    {
      source: "PRODUKSI_PEMAKAIAN_BAHAN" as const,
      amount: biayaRecord.biaya_bahan_baku ?? 0,
      description: `Pemakaian bahan baku batch ${existing.kode_batch}`,
    },
    {
      source: "PRODUKSI_TKL" as const,
      amount: biayaRecord.biaya_tkl ?? 0,
      description: `Biaya tenaga kerja langsung batch ${existing.kode_batch}`,
    },
    {
      source: "PRODUKSI_BOP" as const,
      amount: biayaRecord.biaya_bop ?? 0,
      description: `Biaya overhead produksi batch ${existing.kode_batch}`,
    },
  ].map((journal) => ({ ...journal, amount: Number(journal.amount) }));

  for (const journal of costJournalSources) {
    if (journal.amount > 0) {
      await assertProductionJournalMappingConfigured(journal.source);
    }
  }

  const hpp = await repository.upsertHpp({
    id_batch: id,
    total_biaya_produksi: total,
    hpp_per_unit: hppPerUnit,
  });

  const journals = [];
  for (const journal of costJournalSources) {
    if (journal.amount === 0) continue;
    journals.push(
      await createAutomaticDraftJurnalProduksi({
        tanggal_jurnal: new Date().toISOString().slice(0, 10),
        deskripsi: journal.description,
        jenis_sumber: journal.source,
        sumber_id: id,
        nominal: journal.amount,
        actor_id: actorId,
      }),
    );
  }

  // Batch yang sudah dirilis QC sebelum HPP disahkan: buat jurnal penyelesaian sekarang.
  if (existing.status_mutu === "Dirilis QC") {
    await assertProductionJournalMappingConfigured("PRODUKSI_PENYELESAIAN");
    journals.push(
      await createAutomaticDraftJurnalProduksi({
        tanggal_jurnal: new Date().toISOString().slice(0, 10),
        deskripsi: `Penyelesaian produk jadi batch ${String(existing.kode_batch ?? "")}`,
        jenis_sumber: "PRODUKSI_PENYELESAIAN",
        sumber_id: id,
        nominal: total,
        actor_id: actorId,
      }),
    );
  }

  const otorisasi = await repository.createOtorisasi({
    id_hpp: hpp.id_hpp,
    jenis_transaksi: "HPP Batch",
    status_persetujuan: "Terverifikasi Audit",
    tanggal_persetujuan: new Date().toISOString().split("T")[0],
    catatan_controller: validated.controller_note,
  });

  return {
    ...existing,
    actual_quantity: qty,
    hpp_per_unit: hppPerUnit,
    total_biaya_produksi: total,
    jurnal_otomatis: journals,
    otorisasi_akuntansi: [otorisasi],
  };
}

function firstRelation(value: unknown): Record<string, unknown> | null {
  const record = Array.isArray(value) ? value[0] : value;
  return record && typeof record === "object"
    ? (record as Record<string, unknown>)
    : null;
}

function hasApprovedHpp(batch: Record<string, unknown> | null | undefined) {
  const hpp = firstRelation(batch?.perhitungan_hpp);
  const totalCost = Number(hpp?.total_biaya_produksi);
  return Number.isFinite(totalCost) && totalCost > 0;
}

async function createBatchCompletionJournal(
  batch: Record<string, unknown>,
  actorId: number,
) {
  const hpp = firstRelation(batch.perhitungan_hpp);
  const totalCost = Number(hpp?.total_biaya_produksi);
  if (!Number.isFinite(totalCost) || totalCost <= 0) {
    throw new Error(
      "HPP batch harus disahkan sebelum jurnal penyelesaian dapat dibuat.",
    );
  }

  return createAutomaticDraftJurnalProduksi({
    tanggal_jurnal: new Date().toISOString().slice(0, 10),
    deskripsi: `Penyelesaian produk jadi batch ${String(batch.kode_batch ?? "")}`,
    jenis_sumber: "PRODUKSI_PENYELESAIAN",
    sumber_id: Number(batch.id_batch),
    nominal: totalCost,
    actor_id: actorId,
  });
}
