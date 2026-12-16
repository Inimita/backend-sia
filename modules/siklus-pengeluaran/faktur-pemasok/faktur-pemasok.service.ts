
import * as repository from "./faktur-pemasok.repository";

import * as poRepository from "../pesanan-pembelian/pesanan-pembelian.repository";
import * as penerimaanRepository from "../penerimaan-barang/penerimaan-barang.repository";

import {
  createFakturPemasokSchema,
  fakturPemasokIdSchema,
  listFakturPemasokQuerySchema,
  updateStatusPencocokanSchema,
} from "./faktur-pemasok.schema";

import type {
  CreateFakturPemasokInput,
  DetailFakturPemasokInsert,
  FakturPemasokInsert,
  ListFakturPemasokOptions,
} from "./faktur-pemasok.types";

const MAX_INTEGER_ID = 2147483647;
const ONE_HUNDRED = BigInt(100);

function requireActorId(actorId: number): number {
  if (
    !Number.isInteger(actorId) ||
    actorId <= 0 ||
    actorId > MAX_INTEGER_ID
  ) {
    throw new Error("ID pengguna tidak valid");
  }

  return actorId;
}

function toScaled(value: number | string): bigint {
  const text = String(value).trim();

  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
    throw new Error("Format angka tidak valid");
  }

  const [integerPart, decimalPart = ""] = text.split(".");

  return (
    BigInt(integerPart) * ONE_HUNDRED +
    BigInt(decimalPart.padEnd(2, "0"))
  );
}

function toCents(value: number | string): bigint {
  return toScaled(value);
}

function fromCents(value: bigint): string {
  const integerPart = value / ONE_HUNDRED;
  const decimalPart = (value % ONE_HUNDRED)
    .toString()
    .padStart(2, "0");

  return `${integerPart}.${decimalPart}`;
}

function calculateLineSubtotal(
  quantity: number | string,
  unitPrice: number | string,
): bigint {
  const product = toScaled(quantity) * toScaled(unitPrice);

  // Pembulatan dua angka desimal.
  return (product + BigInt(50)) / ONE_HUNDRED;
}

function normalizeQuantity(value: number | string): string {
  return fromCents(toScaled(value));
}

function normalizeMoney(value: number | string): string {
  return fromCents(toCents(value));
}

export async function listFakturPemasok(query: unknown) {
  const options = listFakturPemasokQuerySchema.parse(query);

  return repository.findAll(
    options as ListFakturPemasokOptions,
  );
}

export async function getFakturPemasokById(id: string) {
  const fakturId = fakturPemasokIdSchema.parse(id);

  const faktur = await repository.findById(fakturId);

  if (!faktur) {
    throw new Error("Faktur pemasok tidak ditemukan");
  }

  const [pemasok, details] = await Promise.all([
    repository.findPemasok(faktur.pemasok_id),
    repository.findDetails(faktur.faktur_id),
  ]);

  return {
    ...faktur,
    pemasok,
    details,
  };
}

export async function createFakturPemasok(
  input: unknown,
  actorId: number,
) {
  const dicatatOleh = requireActorId(actorId);
  const data = createFakturPemasokSchema.parse(input) as CreateFakturPemasokInput;

  const pemasok = await repository.findPemasok(data.pemasok_id);

  if (!pemasok) {
    throw new Error("Pemasok tidak ditemukan");
  }

  if (
    pemasok.status?.toLowerCase() === "nonaktif" ||
    pemasok.status?.toLowerCase() === "tidak aktif"
  ) {
    throw new Error(
      "Faktur tidak dapat dicatat untuk pemasok yang tidak aktif",
    );
  }

  const po = await poRepository.findById(data.po_id);

  if (!po) {
    throw new Error("Pesanan pembelian tidak ditemukan");
  }

  if (po.pemasok_id !== data.pemasok_id) {
    throw new Error(
      "Pemasok faktur harus sama dengan pemasok pada PO",
    );
  }

  if (po.status_persetujuan !== "Disetujui") {
    throw new Error(
      "Faktur hanya dapat dicatat untuk PO yang telah disetujui",
    );
  }

  if (!po.tanggal_dikirim) {
    throw new Error(
      "Faktur hanya dapat dicatat setelah PO dikirim ke pemasok",
    );
  }

  const duplicate = await repository.findBySupplierAndInvoiceNumber(
    data.pemasok_id,
    data.nomor_faktur,
  );

  if (duplicate) {
    throw new Error(
      "Nomor faktur tersebut sudah tercatat untuk pemasok ini",
    );
  }

  const [poDetails, receipts] = await Promise.all([
    poRepository.findDetailsByPoId(data.po_id),
    penerimaanRepository.findByPoId(data.po_id),
  ]);

  if (poDetails.length === 0) {
    throw new Error("Detail PO tidak ditemukan");
  }

  if (receipts.length === 0) {
    throw new Error(
      "Faktur belum dapat dicocokkan karena barang belum diterima",
    );
  }

  const poMaterialMap = new Map<
    number,
    { quantity: bigint; unitPrice: bigint }
  >();

  for (const detail of poDetails) {
    const existing = poMaterialMap.get(detail.bahan_id);

    if (existing) {
      if (existing.unitPrice !== toScaled(detail.harga_satuan)) {
        throw new Error(
          "Harga bahan pada detail PO tidak konsisten",
        );
      }

      existing.quantity += toScaled(detail.jumlah);
    } else {
      poMaterialMap.set(detail.bahan_id, {
        quantity: toScaled(detail.jumlah),
        unitPrice: toScaled(detail.harga_satuan),
      });
    }
  }

  const acceptedByMaterial = new Map<number, bigint>();
  
  const matchingReasons: string[] = [];

  for (const receipt of receipts) {
    if (
      receipt.status_qc !== "Lolos" &&
      receipt.status_qc !== "Sebagian Lolos"
    ) {
      throw new Error(
        "Semua penerimaan barang pada PO harus menyelesaikan QC terlebih dahulu",
      );
    }

    const receiptDetails = await penerimaanRepository.findDetails(
      receipt.penerimaan_id,
    );

    if (receiptDetails.length === 0) {
      throw new Error(
        "Detail penerimaan barang tidak ditemukan",
      );
    }

    for (const detail of receiptDetails) {
      if (!poMaterialMap.has(detail.bahan_id)) {
        throw new Error(
          "Bahan pada penerimaan tidak terdaftar dalam PO",
        );
      }

      if (
        detail.jumlah_diterima === null ||
        detail.jumlah_lolos === null ||
        detail.jumlah_ditolak === null
      ) {
        throw new Error(
          "Data hasil QC penerimaan belum lengkap",
        );
      }

      const received = toScaled(detail.jumlah_diterima);
      const accepted = toScaled(detail.jumlah_lolos);
      const rejected = toScaled(detail.jumlah_ditolak);

      if (accepted + rejected !== received) {
        throw new Error(
          "Jumlah lolos dan ditolak harus sama dengan jumlah diterima",
        );
      }

      

      acceptedByMaterial.set(
        detail.bahan_id,
        (acceptedByMaterial.get(detail.bahan_id) ?? BigInt(0)) +
          accepted,
      );
    }
  }

  for (const [bahanId, accepted] of acceptedByMaterial) {
    const ordered = poMaterialMap.get(bahanId)?.quantity ?? BigInt(0);

    if (accepted > ordered) {
      throw new Error(
        "Jumlah barang lolos QC melebihi jumlah yang dipesan pada PO",
      );
    }
  }

  const headerSubtotal = toCents(data.subtotal);
  const headerTax = toCents(data.jumlah_pajak);
  const headerTotal = toCents(data.total_faktur);

  if (headerSubtotal + headerTax !== headerTotal) {
    throw new Error(
      "Total faktur harus sama dengan subtotal ditambah pajak",
    );
  }

  let calculatedSubtotal = BigInt(0);
  const detailInserts: DetailFakturPemasokInsert[] = [];

  for (const detail of data.details) {
    const poMaterial = poMaterialMap.get(detail.bahan_id);

    if (!poMaterial) {
      throw new Error(
        "Bahan pada faktur tidak terdaftar dalam PO",
      );
    }

    const billedQuantity = toScaled(detail.jumlah_ditagihkan);
    const billedUnitPrice = toScaled(detail.harga_satuan);
    const acceptedQuantity =
      acceptedByMaterial.get(detail.bahan_id) ?? BigInt(0);

    if (billedUnitPrice !== poMaterial.unitPrice) {
      matchingReasons.push(
        `Harga bahan ID ${detail.bahan_id} berbeda dari harga pada PO`,
      );
    }

    if (billedQuantity !== acceptedQuantity) {
      matchingReasons.push(
        `Jumlah tagihan bahan ID ${detail.bahan_id} berbeda dari jumlah lolos QC`,
      );
    }

    if (acceptedQuantity <= BigInt(0)) {
      matchingReasons.push(
        `Bahan ID ${detail.bahan_id} belum memiliki jumlah barang lolos QC`,
      );
    }

    const lineSubtotal = calculateLineSubtotal(
      detail.jumlah_ditagihkan,
      detail.harga_satuan,
    );

    calculatedSubtotal += lineSubtotal;

    detailInserts.push({
      faktur_id: 0,
      bahan_id: detail.bahan_id,
      jumlah_ditagihkan: normalizeQuantity(
        detail.jumlah_ditagihkan,
      ),
      harga_satuan: normalizeMoney(detail.harga_satuan),
      subtotal: fromCents(lineSubtotal),
    });
  }

  if (calculatedSubtotal !== headerSubtotal) {
    throw new Error(
      "Subtotal faktur tidak sama dengan jumlah subtotal seluruh detail bahan",
    );
  }

  const header: FakturPemasokInsert = {
    pemasok_id: data.pemasok_id,
    po_id: data.po_id,
    nomor_faktur: data.nomor_faktur,
    tanggal_faktur: data.tanggal_faktur,
    tanggal_jatuh_tempo: data.tanggal_jatuh_tempo,
    subtotal: normalizeMoney(data.subtotal),
    jumlah_pajak: normalizeMoney(data.jumlah_pajak),
    total_faktur: normalizeMoney(data.total_faktur),
    status_pencocokan: "Menunggu Pencocokan",
    alasan_penahanan: null,
    dicatat_oleh: dicatatOleh,
  };

  const createdFaktur = await repository.create(header);

  try {
    await repository.createDetails(
      detailInserts.map((detail) => ({
        ...detail,
        faktur_id: createdFaktur.faktur_id,
      })),
    );
  } catch (error) {
    await repository.deleteById(createdFaktur.faktur_id);
    throw error;
  }

  if (matchingReasons.length > 0) {
    const reason = matchingReasons.join("; ").slice(0, 500);

    const held = await repository.hold(
      createdFaktur.faktur_id,
      reason,
    );

    if (!held) {
      throw new Error(
        "Faktur gagal ditahan karena statusnya telah berubah",
      );
    }
  }

  return getFakturPemasokById(
    String(createdFaktur.faktur_id),
  );
}

export async function holdFakturPemasok(
  id: string,
  input: unknown,
) {
  const fakturId = fakturPemasokIdSchema.parse(id);
  const data = updateStatusPencocokanSchema.parse(input);

  const faktur = await repository.findById(fakturId);

  if (!faktur) {
    throw new Error("Faktur pemasok tidak ditemukan");
  }

  if (faktur.status_pencocokan !== "Menunggu Pencocokan") {
    throw new Error(
      "Hanya faktur yang menunggu pencocokan yang dapat ditahan",
    );
  }

  const updated = await repository.hold(
    fakturId,
    data.alasan_penahanan,
  );

  if (!updated) {
    throw new Error(
      "Faktur gagal ditahan karena statusnya telah berubah",
    );
  }

  return getFakturPemasokById(String(fakturId));
}
