import * as repository from "./permintaan-bahan.repository";

import {
  crpZEAWYtiB6bJ16NuLbGCc6CZ6jJdKfb63,
  permintaanBahanIdSchema,
  permintaanBahanQuerySchema,
  verpZEAWYtiB6bJ16NuLbGCc6CZ6jJdKfb63,
} from "./permintaan-bahan.schema";

import type {
  CreateDetailPermintaanBahanRecord,
  CreatePermintaanBahanInput,
  PermintaanBahanQuery,
  VerifyPermintaanBahanInput,
  VerificationDetailUpdate,
} from "./permintaan-bahan.types";

/**
 * Memvalidasi ID aktor.
 * ID pengguna pada SQL merupakan INTEGER biasa,
 * sehingga identitas harus disediakan oleh lapisan API.
 */
function requireActorId(actorId: number): number {
  if (
    !Number.isSafeInteger(actorId) ||
    actorId <= 0 ||
    actorId > 2147483647
  ) {
    throw new Error("Identitas pengguna tidak valid");
  }

  return actorId;
}

/**
 * Mengubah nilai NUMERIC(15,2) menjadi satuan sen
 * untuk menghindari kesalahan perhitungan desimal.
 */
function toMinorUnits(value: number): number {
  const result = Math.round(value * 100);

  if (!Number.isSafeInteger(result)) {
    throw new Error("Nilai jumlah bahan berada di luar batas aman");
  }

  return result;
}

/**
 * Mengambil daftar FPBB.
 */
export async function getPermintaanBahan(query: unknown = {}) {
  const validatedQuery = permintaanBahanQuerySchema.parse(query);

  return repository.findAll(
    validatedQuery as PermintaanBahanQuery,
  );
}

/**
 * Mengambil FPBB berdasarkan ID.
 */
export async function getPermintaanBahanById(id: unknown) {
  const validatedId = permintaanBahanIdSchema.parse(id);

  const result = await repository.findById(validatedId);

  if (!result) {
    throw new Error("Permintaan bahan tidak ditemukan");
  }

  return result;
}

/**
 * Membuat FPBB baru.
 *
 * Status awal:
 * Menunggu Verifikasi Gudang
 */
export async function createPermintaanBahan(
  input: unknown,
  actorId: number,
) {
  const validatedActorId = requireActorId(actorId);

  const validatedInput = crpZEAWYtiB6bJ16NuLbGCc6CZ6jJdKfb63.parse(
    input,
  ) as CreatePermintaanBahanInput;

  const materialIds = validatedInput.details.map(
    (detail) => detail.bahan_id,
  );

  const materials = await repository.findMaterials(materialIds);

  if (materials.length !== materialIds.length) {
    throw new Error(
      "Satu atau lebih bahan tidak ditemukan pada master bahan",
    );
  }

  const materialById = new Map(
    materials.map((material) => [material.bahan_id, material]),
  );

  const detailRows: CreateDetailPermintaanBahanRecord[] =
    validatedInput.details.map((detail) => {
      const material = materialById.get(detail.bahan_id);

      if (!material) {
        throw new Error(
          `Bahan dengan ID ${detail.bahan_id} tidak ditemukan`,
        );
      }

      return {
        bahan_id: detail.bahan_id,
        jumlah: detail.jumlah,
        satuan: detail.satuan ?? material.satuan,
        permintaan_id: 0,
      };
    });

  return repository.create(
    validatedInput,
    validatedActorId,
    detailRows,
  );
}

/**
 * Memverifikasi FPBB oleh Gudang.
 *
 * Perhitungan:
 * jumlah_dibeli = max(jumlah_diminta - stok_tersedia, 0)
 *
 * Hasil:
 * - Stok Mencukupi: seluruh jumlah_dibeli = 0.
 * - Terverifikasi: ada kebutuhan pembelian dan FPBB layak.
 * - Tidak Memenuhi Syarat: ada kebutuhan pembelian tetapi FPBB
 *   dinyatakan tidak layak menjadi dasar PO.
 */
export async function verifyPermintaanBahan(
  requestId: unknown,
  actorId: number,
  input: unknown,
) {
  const validatedRequestId = permintaanBahanIdSchema.parse(
    requestId,
  );

  const validatedActorId = requireActorId(actorId);

  const validatedInput = verpZEAWYtiB6bJ16NuLbGCc6CZ6jJdKfb63.parse(
    input,
  ) as VerifyPermintaanBahanInput;

  const existing = await repository.findById(validatedRequestId);

  if (!existing) {
    throw new Error("Permintaan bahan tidak ditemukan");
  }

  if (existing.status !== "Menunggu Verifikasi Gudang") {
    throw new Error(
      "Hanya FPBB yang menunggu verifikasi Gudang yang dapat diverifikasi",
    );
  }

  const existingDetails = existing.details;

  if (existingDetails.length === 0) {
    throw new Error("FPBB tidak memiliki detail bahan");
  }

  if (validatedInput.details.length !== existingDetails.length) {
    throw new Error(
      "Semua detail bahan harus diperiksa dalam satu proses verifikasi",
    );
  }

  const existingById = new Map(
    existingDetails.map((detail) => [
      detail.detail_permintaan_id,
      detail,
    ]),
  );

  const verificationUpdates: VerificationDetailUpdate[] =
    validatedInput.details.map((detail) => {
      const previous = existingById.get(
        detail.detail_permintaan_id,
      );

      if (!previous) {
        throw new Error(
          `Detail ${detail.detail_permintaan_id} bukan bagian dari FPBB ini`,
        );
      }

      const requestedCents = toMinorUnits(
        Number(previous.jumlah),
      );

      const availableCents = toMinorUnits(
        detail.stok_tersedia,
      );

      const purchaseCents = Math.max(
        requestedCents - availableCents,
        0,
      );

      return {
        detail_permintaan_id: detail.detail_permintaan_id,
        stok_tersedia: detail.stok_tersedia,
        jumlah_dibeli: purchaseCents / 100,
        previous_stok_tersedia: previous.stok_tersedia,
        previous_jumlah_dibeli: previous.jumlah_dibeli,
      };
    });

  const hasPurchaseRequirement = verificationUpdates.some(
    (detail) => detail.jumlah_dibeli > 0,
  );

  let nextStatus:
    | "Terverifikasi"
    | "Stok Mencukupi"
    | "Tidak Memenuhi Syarat";

  if (!hasPurchaseRequirement) {
    nextStatus = "Stok Mencukupi";
  } else if (validatedInput.layak_diproses) {
    nextStatus = "Terverifikasi";
  } else {
    nextStatus = "Tidak Memenuhi Syarat";
  }

  return repository.saveVerification(
    validatedRequestId,
    validatedActorId,
    verificationUpdates,
    nextStatus,
    validatedInput.catatan_perubahan ?? null,
  );
}