import * as repository from "./batches.repository";
import {
  createBatchSchema,
  recordHasilSchema,
  qcActionSchema,
  storageConfirmSchema,
  hppReviewSchema,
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
  if (!existing) throw new Error("Batch tidak ditemukan");
  if (existing.status_mutu !== "Dalam Proses") {
    throw new Error("Batch tidak dalam status Dalam Proses");
  }

  // Update status batch
  const updated = await repository.update(id, {
    status_mutu: "Menunggu QC",
  });

  // Catat QC awal
  await repository.createQc({
    id_batch: id,
    jenis_pemeriksaan: "Hasil Produksi",
    tanggal_pemeriksaan: new Date().toISOString().split("T")[0],
    hasil: validated.process_note ?? "Proses UHT & pengemasan selesai.",
    status: "Menunggu QC",
  });

  return updated;
}

export async function processQc(id: number, input: unknown) {
  const validated = qcActionSchema.parse(input);
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Batch tidak ditemukan");
  if (existing.status_mutu !== "Menunggu QC") {
    throw new Error("Batch tidak dalam status Menunggu QC");
  }

  if (validated.action === "rilis") {
    await repository.update(id, { status_mutu: "Dirilis QC" });
    await repository.updateQcStatus(id, "Dirilis QC");
    return repository.findById(id);
  } else {
    if (!validated.hold_reason) {
      throw new Error("Alasan penahanan wajib diisi");
    }
    await repository.update(id, { status_mutu: "Ditahan" });
    await repository.createQc({
      id_batch: id,
      jenis_pemeriksaan: "QC Hold",
      tanggal_pemeriksaan: new Date().toISOString().split("T")[0],
      hasil: validated.hold_reason,
      status: "Ditahan",
    });
    return repository.findById(id);
  }
}

export async function confirmStorage(id: number, input: unknown) {
  const validated = storageConfirmSchema.parse(input);
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Batch tidak ditemukan");
  
  console.log("STATUS MUTU:", existing.status_mutu); // baris baru ini
  
  if (existing.status_mutu !== "Dirilis QC") {
    throw new Error("Batch belum dirilis QC");
  }
  await repository.upsertStorage({
    id_batch: id,
    lokasi_rak: validated.asrs_location,
    tanggal_simpan: new Date().toISOString().split("T")[0],
  });

  // Update persediaan barang jadi
  await repository.update(id, { status_mutu: "Dirilis QC" });

  return repository.findById(id);
}

export async function reviewHpp(id: number, input: unknown) {
  const validated = hppReviewSchema.parse(input);
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Batch tidak ditemukan");

  const biayaArr = Array.isArray(existing.biaya_produksi)
    ? existing.biaya_produksi
    : existing.biaya_produksi
      ? [existing.biaya_produksi]
      : [];

  console.log("BIAYA:", JSON.stringify(biayaArr));

  if (biayaArr.length === 0) throw new Error("Data biaya produksi belum ada");

  const biayaRecord = biayaArr[0];
  const total =
    (biayaRecord.biaya_bahan_baku ?? 0) +
    (biayaRecord.biaya_tkl ?? 0) +
    (biayaRecord.biaya_bop ?? 0);

  const qty =
    (existing.actual_quantity as number | null) ??
    (existing.target_quantity as number | null) ??
    1;

  const hppPerUnit = Math.round(total / qty);

  const hpp = await repository.upsertHpp({
    id_batch: id,
    total_biaya_produksi: total,
    hpp_per_unit: hppPerUnit,
  });

  await repository.createOtorisasi({
    id_hpp: hpp.id_hpp,
    jenis_transaksi: "HPP Batch",
    status_persetujuan: "Terverifikasi Audit",
    tanggal_persetujuan: new Date().toISOString().split("T")[0],
  });

  return {
    ...existing,
    hpp_per_unit: hppPerUnit,
    total_biaya_produksi: total,
    controller_note: validated.controller_note,
  };
}