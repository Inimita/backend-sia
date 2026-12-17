
import * as repository from "./mrp.repository";
import type { MrpItem } from "./mrp.types";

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

function toNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

export async function getMrpSummary(): Promise<MrpItem[]> {
  const orders = await repository.findMrpOrders();

  const grouped = new Map<
    string,
    {
      id_bahan: string;
      code: string;
      nama_bahan: string;
      satuan: string | null;
      stok_tersedia: number;
      total_kebutuhan: number;
      order_terkait: string[];
    }
  >();

  for (const orderValue of orders) {
    const order = asRecord(orderValue);
    if (!order) continue;

    const orderId = String(order.id_order ?? "");
    const targetQuantity = toNumber(order.target_quantity);

    if (!orderId || targetQuantity <= 0) continue;

    const rencana = asRecords(order.rencana_produksi)[0];
    const bom = asRecords(rencana?.bom)[0];
    const detailBom = asRecords(bom?.detail_bom);

    for (const detail of detailBom) {
      const bahan = asRecords(detail.bahan)[0];
      if (!bahan?.bahan_id) continue;

      const bahanId = String(bahan.bahan_id);
      const totalKebutuhanOrder =
        toNumber(detail.jumlah_kebutuhan) * targetQuantity;

      const existing = grouped.get(bahanId);

      if (existing) {
        existing.total_kebutuhan += totalKebutuhanOrder;

        if (!existing.order_terkait.includes(orderId)) {
          existing.order_terkait.push(orderId);
        }
      } else {
        grouped.set(bahanId, {
          id_bahan: bahanId,
          // Kode MRP = kode master bahan (mis. RM-001), cadangan ke ID.
          code: String(bahan.kode_bahan ?? bahanId),
          nama_bahan: String(bahan.nama_bahan ?? ""),
          satuan: bahan.satuan ? String(bahan.satuan) : null,
          stok_tersedia: toNumber(bahan.stok_saat_ini),
          total_kebutuhan: totalKebutuhanOrder,
          order_terkait: [orderId],
        });
      }
    }
  }

  return Array.from(grouped.values()).map((bahan) => {
    const kekurangan = Math.max(
      0,
      bahan.total_kebutuhan - bahan.stok_tersedia,
    );

    return {
      ...bahan,
      kekurangan,
      status:
        kekurangan > 0
          ? ("Kekurangan stok" as const)
          : ("Tersedia lengkap" as const),
    };
  });
}