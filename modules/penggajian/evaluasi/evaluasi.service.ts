import * as repository from "./evaluasi.repository";
import { createEvaluasiSchema, updateEvaluasiSchema } from "./evaluasi.schema";
import type { EvaluasiFilter } from "./evaluasi.types";

export async function getAllEvaluasi(filters?: EvaluasiFilter) {
  return repository.findAll(filters);
}

export async function getEvaluasiById(id: number) {
  const data = await repository.findById(id);
  if (!data) throw new Error("Data evaluasi kinerja tidak ditemukan");
  return data;
}

export async function createEvaluasi(input: unknown) {
  const validated = createEvaluasiSchema.parse(input);

  const duplicate = await repository.findByKaryawanAndPeriode(
    validated.id_karyawan,
    validated.periode_evaluasi
  );
  if (duplicate) {
    throw new Error("Evaluasi kinerja karyawan untuk periode tersebut sudah ada");
  }

  const created = await repository.create(validated);
  return repository.findById(created.id_evaluasi);
}

export async function updateEvaluasi(id: number, input: unknown) {
  const validated = updateEvaluasiSchema.parse(input);
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Data evaluasi kinerja tidak ditemukan");

  await repository.update(id, validated);
  return repository.findById(id);
}

export async function deleteEvaluasi(id: number) {
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Data evaluasi kinerja tidak ditemukan");

  const used = await repository.isUsedInPenggajian(id);
  if (used) {
    throw new Error(
      "Evaluasi kinerja tidak bisa dihapus karena sudah terhubung ke data penggajian"
    );
  }

  return repository.remove(id);
}