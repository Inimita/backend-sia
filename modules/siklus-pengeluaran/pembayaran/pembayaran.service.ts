import * as repository from "./pembayaran.repository";
import { createAutoJurnalForPembayaran } from "../akuntansi/akuntansi.service";

import {
  createPembayaranSchema,
  listPembayaranQuerySchema,
  pembayaranIdSchema,
} from "./pembayaran.schema";

import type {
  AlokasiPembayaranEnrichedRecord,
  AlokasiPembayaranInsert,
  AlokasiPembayaranRecord,
  CreatePembayaranInput,
  ListPembayaranOptions,
  PembayaranInsert,
  PembayaranListResult,
  PembayaranRecord,
  PembayaranWithAllocations,
  StatusUtang,
  UpdateSaldoUtangInput,
} from "./pembayaran.types";

const MAX_INTEGER_ID = 2147483647;
const MAX_MONEY_CENTS = BigInt("999999999999999999");
const ONE_HUNDRED = BigInt(100);
const ZERO = BigInt(0);

function requireActorId(actorId: number): number {
  if (
    !Number.isSafeInteger(actorId) ||
    actorId <= 0 ||
    actorId > MAX_INTEGER_ID
  ) {
    throw new Error("Identitas pengguna tidak valid");
  }

  return actorId;
}



function toCents(value: number | string): bigint {
  const text = String(value);

  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
    throw new Error("Format nilai uang tidak valid");
  }

  const [integerPart, decimalPart = ""] = text.split(".");

  return (
    BigInt(integerPart) * ONE_HUNDRED +
    BigInt(decimalPart.padEnd(2, "0"))
  );
}

function fromCents(value: bigint): string {
  if (value < ZERO || value > MAX_MONEY_CENTS) {
    throw new Error("Nilai uang melebihi batas NUMERIC(18,2)");
  }

  const integerPart = value / ONE_HUNDRED;
  const decimalPart = String(value % ONE_HUNDRED).padStart(2, "0");

  return `${integerPart.toString()}.${decimalPart}`;
}

function determineDebtStatus(
  remaining: bigint,
): StatusUtang {
  if (remaining === ZERO) {
    return "Lunas";
  }

  return "Dibayar Sebagian";
}

function getPaymentDate(
  value: string | null | undefined,
): string {
  return value ?? repository.getTodayPaymentDate();
}

function requirePositiveMoney(
  value: bigint,
  fieldName: string,
): void {
  if (value <= ZERO) {
    throw new Error(`${fieldName} harus lebih besar dari nol`);
  }

  if (value > MAX_MONEY_CENTS) {
    throw new Error(`${fieldName} melebihi batas NUMERIC(18,2)`);
  }
}

async function enrichPayments(
  payments: PembayaranRecord[],
  allocations: AlokasiPembayaranRecord[],
): Promise<PembayaranWithAllocations[]> {
  if (payments.length === 0) {
    return [];
  }

  const debtIds = [...new Set(allocations.map((a) => a.utang_id))];
  const debts = await repository.findDebts(debtIds);
  const debtById = new Map(debts.map((d) => [d.utang_id, d]));

  const fakturIds = [...new Set(debts.map((d) => d.faktur_id))];
  const fakturs = await repository.findFaktursByIds(fakturIds);
  const fakturById = new Map(fakturs.map((f) => [f.faktur_id, f]));

  const pemasokIds = [...new Set(fakturs.map((f) => f.pemasok_id))];
  const pemasoks = await repository.findPemasoksByIds(pemasokIds);
  const pemasokById = new Map(pemasoks.map((p) => [p.pemasok_id, p]));

  const allocationsByPayment = new Map<number, AlokasiPembayaranEnrichedRecord[]>();

  for (const allocation of allocations) {
    const debt = debtById.get(allocation.utang_id) ?? null;
    const faktur = debt ? (fakturById.get(debt.faktur_id) ?? null) : null;
    const pemasok = faktur ? (pemasokById.get(faktur.pemasok_id) ?? null) : null;

    const enriched: AlokasiPembayaranEnrichedRecord = {
      ...allocation,
      faktur_id: debt?.faktur_id ?? null,
      pemasok_id: faktur?.pemasok_id ?? null,
      nomor_faktur: faktur?.nomor_faktur ?? null,
      nama_pemasok: pemasok?.nama_pemasok ?? null,
      status_utang: debt?.status_utang ?? null,
    };

    const list = allocationsByPayment.get(allocation.pembayaran_id) ?? [];
    list.push(enriched);
    allocationsByPayment.set(allocation.pembayaran_id, list);
  }

  return payments.map((payment) => ({
    ...payment,
    metode_pembayaran: payment.rekening_bank ? "Transfer Bank" : "-",
    total_pembayaran: payment.jumlah_pembayaran,
    status_pembayaran: "Tercatat",
    allocations: allocationsByPayment.get(payment.pembayaran_id) ?? [],
  }));
}

export async function listPembayaran(
  rawQuery: unknown = {},
): Promise<PembayaranListResult> {
  const options = listPembayaranQuerySchema.parse(rawQuery);

  const result = await repository.findAll(
    options as ListPembayaranOptions,
  );

  if (result.items.length === 0) {
    return {
      items: [],
      total: result.total,
      nextCursor: result.nextCursor,
    };
  }

  const paymentIds = result.items.map((item) => item.pembayaran_id);
  const allocations = await repository.findAllocationsByPaymentIds(paymentIds);
  const enrichedItems = await enrichPayments(result.items, allocations);

  return {
    items: enrichedItems,
    total: result.total,
    nextCursor: result.nextCursor,
  };
}

export async function getPembayaranById(
  rawId: unknown,
): Promise<PembayaranWithAllocations> {
  const id = pembayaranIdSchema.parse(rawId);

  const pembayaran = await repository.findById(id);

  if (!pembayaran) {
    throw new Error("Pembayaran tidak ditemukan");
  }

  const allocations = await repository.findAllocations(id);
  const [enriched] = await enrichPayments([pembayaran], allocations);

  return enriched;
}

/**
 * Mencatat pembayaran dan alokasi ke satu atau beberapa utang.
 *
 * Jumlah pembayaran dihitung dari total alokasi,
 * bukan diterima terpisah dari pengguna.
 *
 * Saldo utang diperbarui setelah header dan alokasi berhasil dibuat.
 * Jika pembaruan saldo gagal, perubahan saldo yang telah dilakukan
 * dicoba untuk dikembalikan dan header pembayaran dihapus.
 */
export async function createPembayaran(
  rawInput: unknown,
  actorId: number,
) {
  const validatedActorId = requireActorId(actorId);

  const input = createPembayaranSchema.parse(
    rawInput,
  ) as CreatePembayaranInput;



  const paymentDate = getPaymentDate(
    input.tanggal_pembayaran,
  );

  const debtIds = input.allocations.map(
    (allocation) => allocation.utang_id,
  );

  const uniqueDebtIds = new Set(debtIds);
  if (uniqueDebtIds.size !== debtIds.length) {
    throw new Error(
      "Satu transaksi utang hanya boleh muncul sekali dalam satu pembayaran",
    );
  }

  const debts = await repository.findDebts(debtIds);

  if (debts.length !== debtIds.length) {
    throw new Error(
      "Satu atau lebih transaksi utang tidak ditemukan",
    );
  }

  const debtById = new Map(
    debts.map((debt) => [debt.utang_id, debt]),
  );

  let totalPaymentCents = ZERO;

  const balanceUpdates: UpdateSaldoUtangInput[] = [];

  for (const allocation of input.allocations) {
    const debt = debtById.get(allocation.utang_id);

    if (!debt) {
      throw new Error(
        `Transaksi utang ${allocation.utang_id} tidak ditemukan`,
      );
    }

    if (
      debt.status_utang !== "Belum Dibayar" &&
      debt.status_utang !== "Dibayar Sebagian"
    ) {
      throw new Error(
        `Transaksi utang ${allocation.utang_id} tidak dapat menerima pembayaran dengan status ${debt.status_utang}`,
      );
    }

    const currentBalance = toCents(
      debt.jumlah_sisa ?? "0",
    );

    const allocationCents = toCents(
      allocation.jumlah_alokasi,
    );

    requirePositiveMoney(
      allocationCents,
      `Alokasi utang ${allocation.utang_id}`,
    );

    if (currentBalance <= ZERO) {
      throw new Error(
        `Transaksi utang ${allocation.utang_id} tidak memiliki sisa tagihan`,
      );
    }

    if (allocationCents > currentBalance) {
      throw new Error(
        `Alokasi pembayaran untuk utang ${allocation.utang_id} melebihi sisa tagihan`,
      );
    }

    const newBalance = currentBalance - allocationCents;

    totalPaymentCents += allocationCents;

    balanceUpdates.push({
      utang_id: debt.utang_id,
      jumlah_sisa_lama: fromCents(currentBalance),
      jumlah_sisa_baru: fromCents(newBalance),
      status_lama: debt.status_utang,
      status_baru: determineDebtStatus(newBalance),
    });
  }

  requirePositiveMoney(
    totalPaymentCents,
    "Total pembayaran",
  );

  if (totalPaymentCents > MAX_MONEY_CENTS) {
    throw new Error(
      "Total pembayaran melebihi batas NUMERIC(18,2)",
    );
  }

  const normalizedAllocations = input.allocations.map((allocation) => ({
    utang_id: allocation.utang_id,
    jumlah_alokasi: fromCents(toCents(allocation.jumlah_alokasi)),
  }));

  const atomicResult = await repository.createPaymentAtomic(
    {
      tanggal_pembayaran: paymentDate,
      rekening_bank: input.rekening_bank,
      referensi_pembayaran: input.referensi_pembayaran ?? null,
      dibayar_oleh: validatedActorId,
      berkas_bukti: input.berkas_bukti ?? null,
    },
    normalizedAllocations,
  );

  if (atomicResult.supported) {
    await repository.setPaymentAuthorizer(
      atomicResult.pembayaranId,
      validatedActorId,
    );
    const createdPayment = await getPembayaranById(atomicResult.pembayaranId);
    const remainingByDebt = new Map(
      balanceUpdates.map((u) => [u.utang_id, u.jumlah_sisa_baru]),
    );

    await createAutoJurnalForPembayaran({
      pembayaranId: createdPayment.pembayaran_id,
      noPembayaran: createdPayment.no_pembayaran,
      tanggalPembayaran: createdPayment.tanggal_pembayaran ?? paymentDate,
      jumlahPembayaran: createdPayment.jumlah_pembayaran ?? fromCents(totalPaymentCents),
      allocations: createdPayment.allocations.map((a) => ({
        utang_id: a.utang_id,
        pemasok_id: a.pemasok_id,
        jumlah_alokasi: a.jumlah_alokasi,
        sisa_baru: remainingByDebt.get(a.utang_id) ?? "0.00",
      })),
      actorId: validatedActorId,
    });

    return createdPayment;
  }

  const paymentInsert: Omit<
    PembayaranInsert,
    "no_pembayaran"
  > = {
    tanggal_pembayaran: paymentDate,
    jumlah_pembayaran: fromCents(totalPaymentCents),
    rekening_bank: input.rekening_bank,
    referensi_pembayaran:
      input.referensi_pembayaran ?? null,
    diotorisasi_oleh: validatedActorId,
    dibayar_oleh: validatedActorId,
    berkas_bukti: input.berkas_bukti ?? null,
  };

  const payment = await repository.createPayment(
    paymentInsert,
  );

  const allocationRows: AlokasiPembayaranInsert[] =
    input.allocations.map((allocation) => ({
      pembayaran_id: payment.pembayaran_id,
      utang_id: allocation.utang_id,
      jumlah_alokasi: fromCents(
        toCents(allocation.jumlah_alokasi),
      ),
    }));

  const appliedUpdates: UpdateSaldoUtangInput[] = [];

  try {
    await repository.createAllocations(allocationRows);

    for (const update of balanceUpdates) {
      const updated = await repository.compareAndSetDebtBalance(
        update,
      );

      if (!updated) {
        throw new Error(
          `Saldo utang ${update.utang_id} berubah saat pembayaran diproses. Periksa data terbaru sebelum mencoba kembali.`,
        );
      }

      appliedUpdates.push(update);
    }
  } catch (error) {
    let rollbackSucceeded = true;

    for (const update of [...appliedUpdates].reverse()) {
      try {
        const rolledBack =
          await repository.compareAndSetDebtBalance({
            utang_id: update.utang_id,
            jumlah_sisa_lama: update.jumlah_sisa_baru,
            jumlah_sisa_baru: update.jumlah_sisa_lama,
            status_lama: update.status_baru,
            status_baru: update.status_lama as StatusUtang,
          });

        if (!rolledBack) {
          rollbackSucceeded = false;
        }
      } catch {
        rollbackSucceeded = false;
      }
    }

    try {
      await repository.deletePayment(payment.pembayaran_id);
    } catch {
      rollbackSucceeded = false;
    }

    if (!rollbackSucceeded) {
      throw new Error(
        `Pembayaran ${payment.pembayaran_id} gagal diselesaikan dan proses pengembalian data tidak seluruhnya berhasil. Periksa pembayaran, alokasi, dan saldo utang sebelum mengulangi proses.`,
      );
    }

    throw error;
  }

  const createdPayment = await getPembayaranById(payment.pembayaran_id);
  const remainingByDebt = new Map(
    balanceUpdates.map((u) => [u.utang_id, u.jumlah_sisa_baru]),
  );

  await createAutoJurnalForPembayaran({
    pembayaranId: createdPayment.pembayaran_id,
    noPembayaran: createdPayment.no_pembayaran,
    tanggalPembayaran: createdPayment.tanggal_pembayaran ?? paymentDate,
    jumlahPembayaran: createdPayment.jumlah_pembayaran ?? fromCents(totalPaymentCents),
    allocations: createdPayment.allocations.map((a) => ({
      utang_id: a.utang_id,
      pemasok_id: a.pemasok_id,
      jumlah_alokasi: a.jumlah_alokasi,
      sisa_baru: remainingByDebt.get(a.utang_id) ?? "0.00",
    })),
    actorId: validatedActorId,
  });

  return createdPayment;
}