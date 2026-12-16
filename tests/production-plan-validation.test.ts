import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateRencanaStockShortages,
  toScaledQuantity,
} from "../modules/produksi/rencana/rencana.calculations";
import { createRencanaSchema } from "../modules/produksi/rencana/rencana.schema";

test("rencana input accepts weeks 1-4 and supported units only", () => {
  const valid = createRencanaSchema.safeParse({
    id_bom: "BOM-1",
    periode: "Januari 2027 - Week 1",
    target_produksi: 100,
    satuan: "karton",
  });
  const typo = createRencanaSchema.safeParse({
    id_bom: "BOM-1",
    periode: "Januri 2027 - Week 1",
    target_produksi: 100,
    satuan: "karton",
  });
  const lastWeek = createRencanaSchema.safeParse({
    id_bom: "BOM-1",
    periode: "Januari 2027 - Week 4",
    target_produksi: 100,
    satuan: "karton",
  });
  const invalidWeek = createRencanaSchema.safeParse({
    id_bom: "BOM-1",
    periode: "Januari 2027 - Week 5",
    target_produksi: 100,
    satuan: "karton",
  });
  const invalidUnit = createRencanaSchema.safeParse({
    id_bom: "BOM-1",
    periode: "Januari 2027 - Week 1",
    target_produksi: 100,
    satuan: "meter",
  });

  assert.equal(valid.success, true);
  assert.equal(lastWeek.success, true);
  assert.equal(typo.success, false);
  assert.equal(invalidWeek.success, false);
  assert.equal(invalidUnit.success, false);
});

test("exact stock balance is not treated as a shortage with decimal BOM quantities", () => {
  const shortages = calculateRencanaStockShortages(
    [
      {
        bahan_id: "RM-1",
        nama_bahan: "Bahan 1",
        satuan: "kg",
        jumlah_per_unit_scaled: toScaledQuantity("0.1", "kebutuhan"),
        stok_scaled: toScaledQuantity("0.3", "stok"),
      },
    ],
    3,
  );

  assert.deepEqual(shortages, []);
});

test("duplicate BOM lines are aggregated and report the exact shortage", () => {
  const shortages = calculateRencanaStockShortages(
    [
      {
        bahan_id: "RM-1",
        nama_bahan: "Bahan 1",
        satuan: "kg",
        jumlah_per_unit_scaled: toScaledQuantity("0.5", "kebutuhan"),
        stok_scaled: toScaledQuantity("2.5", "stok"),
      },
      {
        bahan_id: "RM-1",
        nama_bahan: "Bahan 1",
        satuan: "kg",
        jumlah_per_unit_scaled: toScaledQuantity("0.5", "kebutuhan"),
        stok_scaled: toScaledQuantity("2.5", "stok"),
      },
    ],
    4,
  );

  assert.deepEqual(shortages, [
    {
      bahan_id: "RM-1",
      nama_bahan: "Bahan 1",
      satuan: "kg",
      jumlah_dibutuhkan: 4,
      stok_tersedia: 2.5,
      kekurangan: 1.5,
    },
  ]);
});
