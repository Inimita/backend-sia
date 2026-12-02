import * as repository from "./orders.repository";
import { createOrderSchema, updateOrderSchema } from "./orders.schema";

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
  return repository.create(validated);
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
  console.log("EXISTING ORDER:", JSON.stringify(existing)); // tambah ini
  if (!existing) throw new Error("Production order tidak ditemukan");
  if (existing.status_order !== "Kekurangan bahan") {
    throw new Error("Order tidak dalam status kekurangan bahan");
  }
  return repository.update(id, {
    status_order: "Menunggu bahan (FPBB)",
    planning_note: planningNote,
  });
}

export async function releaseOrder(id: string, batchNumber: string) {
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Production order tidak ditemukan");
  if (existing.status_order !== "Siap dirilis") {
    throw new Error("Order belum siap dirilis");
  }
  return repository.update(id, {
    status_order: "Dirilis ke produksi",
    linked_batch_number: batchNumber,
    planning_note: `Order telah dirilis ke produksi dengan nomor batch ${batchNumber}.`,
  });
}
