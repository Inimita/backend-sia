const QUANTITY_SCALE = BigInt(1_000_000);
const REQUIREMENT_SCALE = QUANTITY_SCALE * QUANTITY_SCALE;

export type RencanaMaterialQuantity = {
  bahan_id: string;
  nama_bahan: string;
  satuan: string;
  jumlah_per_unit_scaled: bigint;
  stok_scaled: bigint;
};

export type RencanaStockShortage = {
  bahan_id: string;
  nama_bahan: string;
  satuan: string;
  jumlah_dibutuhkan: number;
  stok_tersedia: number;
  kekurangan: number;
};

export function toScaledQuantity(value: unknown, label: string): bigint {
  if (value === null || value === undefined || value === "") {
    throw new Error(`Data ${label} pada BOM atau stok bahan tidak tersedia.`);
  }

  const raw = String(value).trim();
  const normalized = raw
    .replace(/(\.\d*?[1-9])0+$/, "$1")
    .replace(/\.0+$/, "");
  const match = /^(\d+)(?:\.(\d+))?$/.exec(normalized);

  if (!match || (match[2]?.length ?? 0) > 6) {
    throw new Error(`Data ${label} pada BOM atau stok bahan tidak valid.`);
  }

  const whole = BigInt(match[1]);
  const fraction = BigInt((match[2] ?? "").padEnd(6, "0") || "0");
  return whole * QUANTITY_SCALE + fraction;
}

function toDisplayQuantity(value: bigint): number {
  const quantity = Number(value) / Number(REQUIREMENT_SCALE);
  if (!Number.isFinite(quantity)) {
    throw new Error("Hasil perhitungan kebutuhan bahan baku terlalu besar.");
  }
  return quantity;
}

export function calculateRencanaStockShortages(
  materials: readonly RencanaMaterialQuantity[],
  target: unknown,
): RencanaStockShortage[] {
  const targetScaled = toScaledQuantity(target, "target produksi");
  const grouped = new Map<string, RencanaMaterialQuantity>();

  for (const material of materials) {
    const existing = grouped.get(material.bahan_id);
    if (!existing) {
      grouped.set(material.bahan_id, { ...material });
      continue;
    }

    if (
      existing.nama_bahan !== material.nama_bahan ||
      existing.satuan !== material.satuan
    ) {
      throw new Error(
        `BOM menggunakan data bahan baku yang tidak konsisten (${material.bahan_id}).`,
      );
    }

    existing.jumlah_per_unit_scaled += material.jumlah_per_unit_scaled;
    if (material.stok_scaled < existing.stok_scaled) {
      existing.stok_scaled = material.stok_scaled;
    }
  }

  return Array.from(grouped.values())
    .map((material) => {
      const requiredScaled =
        material.jumlah_per_unit_scaled * targetScaled;
      const availableScaled = material.stok_scaled * QUANTITY_SCALE;
      const shortageScaled = requiredScaled - availableScaled;

      return {
        bahan_id: material.bahan_id,
        nama_bahan: material.nama_bahan,
        satuan: material.satuan,
        jumlah_dibutuhkan: toDisplayQuantity(requiredScaled),
        stok_tersedia: toDisplayQuantity(availableScaled),
        kekurangan: toDisplayQuantity(shortageScaled),
      };
    })
    .filter((material) => material.kekurangan > 0);
}
