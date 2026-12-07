import * as repository from "./pemasok.repository";

import {
  createPemasokSchema,
  listPemasokQuerySchema,
  pemasokIdSchema,
  updatePemasokSchema,
} from "./pemasok.schema";

import type {
  CreatePemasokInput,
  PemasokListQuery,
  UpdatePemasokInput,
} from "./pemasok.types";

/**
 * Mengambil daftar pemasok.
 */
export async function getAllPemasok(
  query: unknown = {},
) {
  const validatedQuery = listPemasokQuerySchema.parse(query);

  return repository.findAll(
    validatedQuery as PemasokListQuery,
  );
}

/**
 * Mengambil detail pemasok berdasarkan ID.
 */
export async function getPemasokById(id: unknown) {
  const validatedId = pemasokIdSchema.parse(id);

  const pemasok = await repository.findById(validatedId);

  if (!pemasok) {
    throw new Error("Pemasok tidak ditemukan");
  }

  return pemasok;
}

/**
 * Membuat pemasok baru.
 */
export async function createPemasok(input: unknown) {
  const validatedInput = createPemasokSchema.parse(input);

  return repository.create(
    validatedInput as CreatePemasokInput,
  );
}

/**
 * Memperbarui pemasok.
 */
export async function updatePemasok(
  id: unknown,
  input: unknown,
) {
  const validatedId = pemasokIdSchema.parse(id);

  const validatedInput = updatePemasokSchema.parse(input);

  const updated = await repository.update(
    validatedId,
    validatedInput as UpdatePemasokInput,
  );

  if (!updated) {
    throw new Error("Pemasok tidak ditemukan");
  }

  return updated;
}

/**
 * Menghapus pemasok.
 */
export async function deletePemasok(id: unknown) {
  const validatedId = pemasokIdSchema.parse(id);

  const deleted = await repository.remove(validatedId);

  if (!deleted) {
    throw new Error("Pemasok tidak ditemukan");
  }

  return deleted;
}