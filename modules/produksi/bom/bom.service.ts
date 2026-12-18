import * as repository from "./bom.repository";
import { createBomSchema } from "./bom.schema";

export class BomValidationError extends Error {}

export function getAllBoms() {
  return repository.findAllBoms();
}

export function getProducts() {
  return repository.findProducts();
}

export function getBahan() {
  return repository.findBahan();
}

/** ID BOM mengikuti pola yang sudah ada: BOM-<SKU tanpa PRD->-v<n>. */
export function buildBomId(sku: string, versi: string) {
  const code = sku.replace(/^PRD-/i, "").toUpperCase();
  return `BOM-${code}-${versi.toLowerCase()}`;
}

export async function createBom(input: unknown) {
  const validated = createBomSchema.parse(input);
  const product = await repository.findProductById(validated.id_products);
  if (!product) throw new BomValidationError("Produk tidak ditemukan");

  const ids = validated.details.map((detail) => detail.id_bahan);
  const found = await repository.findBahanByIds(ids);
  if (found.length !== new Set(ids).size) {
    throw new BomValidationError("Ada bahan yang tidak terdaftar di master bahan");
  }

  const idBom = buildBomId(String(product.sku), validated.versi);
  if (await repository.bomExists(idBom)) {
    throw new BomValidationError(`BOM ${idBom} sudah ada. Gunakan versi baru.`);
  }

  await repository.insertBom({
    id_bom: idBom,
    id_products: validated.id_products,
    versi: validated.versi.toLowerCase(),
    details: validated.details,
  });

  return { id_bom: idBom };
}
