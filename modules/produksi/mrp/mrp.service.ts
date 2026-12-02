import * as repository from "./mrp.repository";
import type { MrpItem } from "./mrp.types";

export async function getMrpSummary(): Promise<MrpItem[]> {
  const data = await repository.findMrpSummary();

  return data.map((bahan) => {
    const stokTersedia = bahan.stok_saat_ini ?? 0;

    const detailBom = Array.isArray(bahan.detail_bom)
      ? bahan.detail_bom
      : bahan.detail_bom
        ? [bahan.detail_bom]
        : [];

    const totalKebutuhan = detailBom.reduce(
      (acc: number, d: { jumlah_kebutuhan: number }) =>
        acc + (d.jumlah_kebutuhan ?? 0),
      0
    );

    const kekurangan = Math.max(0, totalKebutuhan - stokTersedia);

    return {
      id_bahan: bahan.bahan_id,
      code: bahan.bahan_id,
      nama_bahan: bahan.nama_bahan,
      satuan: bahan.satuan,
      stok_tersedia: stokTersedia,
      total_kebutuhan: totalKebutuhan,
      kekurangan,
      status:
        kekurangan === 0
          ? ("Tersedia lengkap" as const)
          : ("Kekurangan stok" as const),
    };
  });
}
