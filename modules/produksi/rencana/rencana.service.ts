
import * as repository from "./rencana.repository";
import { z } from "zod";
import {
  InsufficientProductionStockError,
  RencanaAvailabilityError,
} from "./rencana.errors";
import {
  calculateRencanaStockShortages,
  toScaledQuantity,
  type RencanaMaterialQuantity,
  type RencanaStockShortage,
} from "./rencana.calculations";
import {
  createRencanaRpcResultSchema,
  createRencanaSchema,
  rencanaStockShortageSchema,
  validateRencanaStockSchema,
} from "./rencana.schema";

type RecordData = Record<string, unknown>;

function asRecord(value: unknown): RecordData | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as RecordData;
}

function asRecords(value: unknown): RecordData[] {
  if (Array.isArray(value)) {
    return value
      .map(asRecord)
      .filter((item): item is RecordData => item !== null);
  }
  const single = asRecord(value);
  return single ? [single] : [];
}

function readScaledQuantity(value: unknown, label: string): bigint {
  try {
    return toScaledQuantity(value, label);
  } catch (error) {
    if (error instanceof Error) {
      throw new RencanaAvailabilityError(error.message);
    }
    throw error;
  }
}

async function getStockShortages(input: {
  id_bom: string;
  target_produksi: number;
}): Promise<RencanaStockShortage[]> {
  const bom = await repository.findActiveBomMaterials(input.id_bom);
  if (!bom) {
    throw new RencanaAvailabilityError("BOM tidak ditemukan atau tidak aktif.");
  }

  const details = asRecords(bom.detail_bom);
  if (details.length === 0) {
    throw new RencanaAvailabilityError("BOM belum memiliki detail bahan baku.");
  }

  const materials: RencanaMaterialQuantity[] = [];

  for (const detail of details) {
    const material = asRecords(detail.bahan)[0];
    const materialId = String(material?.bahan_id ?? "");
    if (!material || !materialId) {
      throw new RencanaAvailabilityError(
        "Detail BOM memiliki bahan baku yang tidak valid.",
      );
    }

    const bomUnit = String(detail.satuan ?? "").trim();
    const stockUnit = String(material.satuan ?? "").trim();
    if (bomUnit && stockUnit && bomUnit !== stockUnit) {
      throw new RencanaAvailabilityError(
        `Satuan BOM tidak sesuai dengan satuan stok bahan ${material.nama_bahan ?? materialId}.`,
      );
    }
    const materialUnit = bomUnit || stockUnit;
    const materialName = String(material.nama_bahan ?? "").trim();
    if (!materialUnit || !materialName) {
      throw new RencanaAvailabilityError(
        `Data satuan atau nama bahan ${materialId} belum lengkap.`,
      );
    }

    const requiredPerUnit = readScaledQuantity(
      detail.jumlah_kebutuhan,
      "jumlah kebutuhan",
    );
    const available = readScaledQuantity(
      material.stok_saat_ini,
      "stok tersedia",
    );
    materials.push({
      bahan_id: materialId,
      nama_bahan: materialName,
      satuan: materialUnit,
      jumlah_per_unit_scaled: requiredPerUnit,
      stok_scaled: available,
    });
  }

  try {
    return calculateRencanaStockShortages(
      materials,
      input.target_produksi,
    );
  } catch (error) {
    if (error instanceof Error) {
      throw new RencanaAvailabilityError(error.message);
    }
    throw error;
  }
}

export async function getAllRencana() {
  return repository.findAll();
}

export async function getActiveBoms() {
  return repository.findActiveBoms();
}

export async function createRencana(input: unknown) {
  const validated = createRencanaSchema.parse(input);
  const result = createRencanaRpcResultSchema.parse(
    await repository.createWithStockCheck(validated),
  );
  if (!result.ok) {
    throw new InsufficientProductionStockError(
      result.shortages,
    );
  }
  return result.rencana;
}

export async function validateRencanaStock(input: unknown) {
  const validated = validateRencanaStockSchema.parse(input);
  const shortages = await getStockShortages(validated);
  return {
    shortages: z.array(rencanaStockShortageSchema).parse(shortages),
  };
}
