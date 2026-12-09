
import * as repository from "./rencana.repository";
import { createRencanaSchema } from "./rencana.schema";

export async function getAllRencana() {
  return repository.findAll();
}

export async function getActiveBoms() {
  return repository.findActiveBoms();
}

export async function createRencana(input: unknown) {
  const validated = createRencanaSchema.parse(input);

  const boms = await repository.findActiveBoms();

  const selectedBom = boms.find(
    (bom) => bom.id_bom === validated.id_bom,
  );

  if (!selectedBom) {
    throw new Error("BOM tidak ditemukan atau tidak aktif.");
  }

  return repository.create(validated);
}
