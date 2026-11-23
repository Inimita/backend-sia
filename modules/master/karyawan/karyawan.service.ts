
import {
  createKaryawanSchema,
  updateKaryawanSchema,
} from "./karyawan.schema";

import * as repository from "./karyawan.repository";

// GET semua karyawan
export async function getAllKaryawanService() {
  return await repository.getAllKaryawan();
}

// GET berdasarkan ID
export async function getKaryawanByIdService(id: number) {
  return await repository.getKaryawanById(id);
}

// POST tambah karyawan
export async function createKaryawanService(body: unknown) {
  const validatedData = createKaryawanSchema.parse(body);

  return await repository.createKaryawan(validatedData);
}

// PATCH update karyawan
export async function updateKaryawanService(
  id: number,
  body: unknown
) {
  const validatedData = updateKaryawanSchema.parse(body);

  return await repository.updateKaryawan(id, validatedData);
}

// DELETE karyawan
export async function deleteKaryawanService(id: number) {
  return await repository.deleteKaryawan(id);
}