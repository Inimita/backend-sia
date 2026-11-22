import * as repository from "./perusahaan.repository";

import {
  perusahaanSchema,
  updatePerusahaanSchema,
} from "./perusahaan.schema";

export async function getAllPerusahaan() {
  return repository.findAll();
}

export async function getPerusahaanById(id: number) {
  const data = await repository.findById(id);

  if (!data) {
    throw new Error("Perusahaan tidak ditemukan");
  }

  return data;
}

export async function createPerusahaan(input: unknown) {
  const validated = perusahaanSchema.parse(input);

  return repository.create(validated);
}

export async function updatePerusahaan(
  id: number,
  input: unknown
) {
  const validated = updatePerusahaanSchema.parse(input);

  const existing = await repository.findById(id);

  if (!existing) {
    throw new Error("Perusahaan tidak ditemukan");
  }

  return repository.update(id, validated);
}

export async function deletePerusahaan(id: number) {
  const existing = await repository.findById(id);

  if (!existing) {
    throw new Error("Perusahaan tidak ditemukan");
  }

  return repository.remove(id);
}