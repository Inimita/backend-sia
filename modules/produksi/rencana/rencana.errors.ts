import type { RencanaStockShortage } from "./rencana.calculations";

export class RencanaAvailabilityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RencanaAvailabilityError";
  }
}

export class InsufficientProductionStockError extends Error {
  constructor(readonly shortages: RencanaStockShortage[]) {
    super("Stok bahan baku tidak mencukupi untuk target produksi.");
    this.name = "InsufficientProductionStockError";
  }
}
