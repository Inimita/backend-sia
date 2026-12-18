import * as repository from "./orders.repository";
import * as batchesRepository from "../batches/batches.repository";
import { createOrderSchema, updateOrderSchema } from "./orders.schema";
import { generateMpsCode } from "./orders.utils";

export async function getAllOrders() {
  return repository.findAll();
}

export async function getOrderById(id: string) {
  const data = await repository.findById(id);
  if (!data) throw new Error("Production order tidak ditemukan");
  return data;
}

export async function createOrder(input: unknown) {
  const validated = createOrderSchema.parse(input);
  const rencana = await repository.findRencanaById(validated.id_rencana);
  if (!rencana) throw new Error("Rencana produksi tidak ditemukan");

  // Order tanpa tanggal sebelumnya ditampilkan memakai periode rencana (mis. "Nov 2026")
  // walau dibuat Desember. Isi tanggal order dengan hari ini (WIB) bila kosong.
  const tanggalOrder =
    validated.tanggal_order ||
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

  return repository.create({
    ...validated,
    tanggal_order: tanggalOrder,
    mps_code:
      validated.mps_code ??
      generateMpsCode(rencana.periode, validated.id_order),
  });
}

export async function updateOrder(id: string, input: unknown) {
  const validated = updateOrderSchema.parse(input);
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Production order tidak ditemukan");
  return repository.update(id, validated);
}

export async function deleteOrder(id: string) {
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Production order tidak ditemukan");
  return repository.remove(id);
}

// Workflow actions
export async function reviewMaterials(id: string, planningNote: string) {
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Production order tidak ditemukan");
  if (existing.status_order !== "Kekurangan bahan") {
    throw new Error("Order tidak dalam status kekurangan bahan");
  }
  return repository.update(id, {
    status_order: "Menunggu bahan (FPBB)",
    planning_note: planningNote,
  });
}

export async function confirmMaterials(id: string, planningNote: string) {
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Production order tidak ditemukan");
  if (existing.status_order !== "Menunggu bahan (FPBB)") {
    throw new Error("Order belum berada pada tahap konfirmasi bahan");
  }
  return repository.update(id, {
    status_order: "Siap dirilis",
    planning_note:
      planningNote.trim() ||
      "PPIC mengonfirmasi bahan tersedia dan dapat diserahkan ke produksi.",
  });
}

export async function releaseOrder(id: string) {
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Production order tidak ditemukan");

  // Hindari membuat batch ganda saat pengguna mengulang request.
const existingBatches = await batchesRepository.findByOrder(id);
  const existingBatch = existingBatches[0];

  if (existingBatch?.kode_batch) {
    if (
      existing.status_order !== "Dirilis ke produksi" ||
      existing.linked_batch_number !== existingBatch.kode_batch
    ) {
      await repository.update(id, {
        status_order: "Dirilis ke produksi",
        linked_batch_number: existingBatch.kode_batch,
        planning_note: `Order telah dirilis ke produksi dengan nomor batch ${existingBatch.kode_batch}.`,
      });
    }
    return repository.findById(id);
  }

  if (existing.status_order !== "Siap dirilis") {
    throw new Error("Order belum siap dirilis");
  }

  // RPC database membuat batch secara atomik.
  const rpcResult = await repository.releaseAtomically(id);
const [createdBatch] = await batchesRepository.findByOrder(id);
  const refreshedOrder = await repository.findById(id);
  const rpcRow = Array.isArray(rpcResult) ? rpcResult[0] : rpcResult;
  const rpcRecord =
    rpcRow && typeof rpcRow === "object"
      ? (rpcRow as Record<string, unknown>)
      : {};

  const batchNumber =
    (typeof rpcRecord.linked_batch_number === "string" &&
      rpcRecord.linked_batch_number) ||
    (typeof rpcRecord.kode_batch === "string" && rpcRecord.kode_batch) ||
    createdBatch?.kode_batch ||
    refreshedOrder?.linked_batch_number;

  if (!batchNumber || !createdBatch) {
    throw new Error(
      "Rilis belum dapat dipastikan: record batch tidak ditemukan. Jangan ulangi rilis sebelum memeriksa batch_produksi.",
    );
  }

  await repository.update(id, {
    status_order: "Dirilis ke produksi",
    linked_batch_number: batchNumber,
    planning_note: `Order telah dirilis ke produksi dengan nomor batch ${batchNumber}.`,
  });

  return repository.findById(id);
}