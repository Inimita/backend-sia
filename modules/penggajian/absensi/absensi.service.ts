import * as repository from "./absensi.repository";
import {
  createAbsensiSchema,
  verifyAbsensiSchema,
  createCutiSchema,
  createLemburSchema,
  approvalActionSchema,
} from "./absensi.schema";
import type { AbsensiFilter } from "./absensi.types";

// ── ABSENSI ──────────────────────────────────────────────

export async function getAllAbsensi(filters?: AbsensiFilter) {
  return repository.findAllAbsensi(filters);
}

export async function getAbsensiById(id: number) {
  const data = await repository.findAbsensiById(id);
  if (!data) throw new Error("Data absensi tidak ditemukan");
  return data;
}

export async function createAbsensi(input: unknown) {
  const validated = createAbsensiSchema.parse(input);
  return repository.createAbsensi(validated);
}

export async function verifyAbsensi(id: number, input: unknown) {
  const validated = verifyAbsensiSchema.parse(input);
  const existing = await repository.findAbsensiById(id);
  if (!existing) throw new Error("Data absensi tidak ditemukan");

  return repository.updateStatusVerifikasiAbsensi(
    id,
    validated.status_verifikasi
  );
}

// ── CUTI / IZIN ──────────────────────────────────────────

export async function getAllCuti(idKaryawan?: number) {
  return repository.findAllCuti(idKaryawan);
}

export async function createCuti(input: unknown) {
  const validated = createCutiSchema.parse(input);
  return repository.createCuti(validated);
}

export async function processCutiApproval(id: number, input: unknown) {
  const validated = approvalActionSchema.parse(input);
  const existing = await repository.findCutiById(id);
  if (!existing) throw new Error("Data cuti/izin tidak ditemukan");
  if (existing.status_persetujuan !== "Menunggu") {
    throw new Error("Pengajuan cuti/izin sudah diproses sebelumnya");
  }

  return repository.updateStatusCuti(id, validated.status_persetujuan);
}

// ── LEMBUR ───────────────────────────────────────────────

export async function getAllLembur(idKaryawan?: number) {
  return repository.findAllLembur(idKaryawan);
}

export async function createLembur(input: unknown) {
  const validated = createLemburSchema.parse(input);
  return repository.createLembur(validated);
}

export async function processLemburApproval(id: number, input: unknown) {
  const validated = approvalActionSchema.parse(input);
  const existing = await repository.findLemburById(id);
  if (!existing) throw new Error("Data lembur tidak ditemukan");
  if (existing.status_persetujuan !== "Menunggu") {
    throw new Error("Pengajuan lembur sudah diproses sebelumnya");
  }

  return repository.updateStatusLembur(id, validated.status_persetujuan);
}