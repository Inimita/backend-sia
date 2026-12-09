import * as repository from "./jurnal.repository";
import { createJurnalSchema, createLaporanSchema } from "./jurnal.schema";
import type { JurnalFilter, LaporanFilter } from "./jurnal.types";

// ── JURNAL PENGGAJIAN ────────────────────────────────────

export async function getAllJurnal(filters?: JurnalFilter) {
  return repository.findAllJurnal(filters);
}

export async function getJurnalById(id: number) {
  const data = await repository.findJurnalById(id);
  if (!data) throw new Error("Data jurnal penggajian tidak ditemukan");
  return data;
}

export async function createJurnal(input: unknown) {
  const validated = createJurnalSchema.parse(input);
  if (validated.debit === 0 && validated.kredit === 0) {
    throw new Error("Nilai debit atau kredit harus lebih dari 0");
  }
  return repository.createJurnal(validated);
}

export async function postJurnal(id: number) {
  const existing = await repository.findJurnalById(id);
  if (!existing) throw new Error("Data jurnal penggajian tidak ditemukan");
  if (existing.status_posting === "Posted") {
    throw new Error("Jurnal sudah berstatus Posted");
  }

  return repository.updateStatusPosting(id, "Posted");
}

// ── UC-09: PENCATATAN JURNAL AKRUAL PENGGAJIAN ───────────

export async function createJurnalAkrual(input: {
  id_penggajian: number;
  akun_beban_gaji_id: number;
  akun_utang_gaji_id: number;
  tgl_jurnal: string;
  jumlah: number;
}) {
  if (input.jumlah <= 0) {
    throw new Error("Jumlah akrual gaji harus lebih dari 0");
  }

  const debitEntry = await repository.createJurnal({
    id_penggajian: input.id_penggajian,
    akun_id: input.akun_beban_gaji_id,
    tgl_jurnal: input.tgl_jurnal,
    debit: input.jumlah,
    kredit: 0,
    status_posting: "Draft",
  });

  const kreditEntry = await repository.createJurnal({
    id_penggajian: input.id_penggajian,
    akun_id: input.akun_utang_gaji_id,
    tgl_jurnal: input.tgl_jurnal,
    debit: 0,
    kredit: input.jumlah,
    status_posting: "Draft",
  });

  return [debitEntry, kreditEntry];
}

// ── LAPORAN PENGGAJIAN ───────────────────────────────────

export async function getAllLaporan(filters?: LaporanFilter) {
  return repository.findAllLaporan(filters);
}

export async function createLaporan(input: unknown) {
  const validated = createLaporanSchema.parse(input);
  return repository.createLaporan(validated);
}