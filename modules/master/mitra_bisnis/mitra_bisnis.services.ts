
import {
  createMitraBisnisSchema,
  updateMitraBisnisSchema,
} from "./mitra_bisnis.schema";

import * as repository from "./mitra_bisnis.repository";

import type {
  CreateMitraBisnisInput,
  UpdateMitraBisnisInput,
} from "./mitra_bisnis.types";

export class MitraBisnisNotFoundError extends Error {
  constructor() {
    super("Mitra bisnis tidak ditemukan");
    this.name = "MitraBisnisNotFoundError";
  }
}

// GET semua mitra
export async function getAllMitraBisnis() {
  return repository.findAll();
}

// GET berdasarkan ID
export async function getMitraBisnisById(id: number) {
  const data = await repository.findById(id);

  if (!data) {
    throw new MitraBisnisNotFoundError();
  }

  return data;
}

// POST tambah mitra
export async function createMitraBisnis(
  input: CreateMitraBisnisInput
) {
  const validatedData =
    createMitraBisnisSchema.parse(input);

  return repository.create(validatedData);
}

// PATCH update mitra
export async function updateMitraBisnis(
  id: number,
  input: UpdateMitraBisnisInput
) {
  const validatedData =
    updateMitraBisnisSchema.parse(input);

  const data = await repository.update(
    id,
    validatedData
  );

  if (!data) {
    throw new MitraBisnisNotFoundError();
  }

  return data;
}

// DELETE mitra
export async function deleteMitraBisnis(id: number) {
  const data = await repository.remove(id);

  if (!data) {
    throw new MitraBisnisNotFoundError();
  }

  return data;
}