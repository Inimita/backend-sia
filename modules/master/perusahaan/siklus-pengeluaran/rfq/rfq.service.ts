import * as repository from "./rfq.repository";

import {
  createRfqSchema,
  evaluateRfqSchema,
  listRfqQuerySchema,
  receiveOfferSchema,
  rfqIdSchema,
  selectRfqSchema,
} from "./rfq.schema";

import type {
  CreateRfqInput,
  EvaluateRfqInput,
  ListRfqOptions,
  RecordRfqOfferInput,
  SelectRfqInput,
} from "./rfq.types";

/**
 * Memastikan ID pengguna valid.
 * Kolom dibuat_oleh pada SQL bertipe INTEGER.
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
 * Tanggal lokal Asia/Jakarta.
 */
function getJakartaDate(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );

  return `${values.year}-${values.month}-${values.day}`;
}

/**
 * Memastikan pemasok tidak memiliki status nonaktif.
 *
 * Karena SQL menggunakan VARCHAR tanpa daftar enum,
 * pemeriksaan dilakukan terhadap nilai status yang jelas
 * menunjukkan pemasok tidak aktif.
 */
function ensureSupplierActive(status: string | null): void {
  const normalized = (status ?? "").trim().toLowerCase();

  const inactiveStatuses = [
    "nonaktif",
    "tidak aktif",
    "inactive",
    "non-active",
  ];

  if (inactiveStatuses.includes(normalized)) {
    throw new Error("Pemasok berstatus tidak aktif");
  }
}

/**
 * Memeriksa status kualifikasi pemasok.
 *
 * Nilai status_kualifikasi adalah VARCHAR bebas.
 * Status kosong dan status yang jelas menunjukkan
 * ketidaklulusan tidak dapat digunakan untuk pemilihan.
 */
function ensureSupplierQualified(status: string | null): void {
  const normalized = (status ?? "").trim().toLowerCase();

  if (!normalized) {
    throw new Error(
      "Status kualifikasi pemasok belum tersedia",
    );
  }

  const disqualifiedTerms = [
    "tidak memenuhi",
    "tidak layak",
    "tidak lulus",
    "ditolak",
    "gagal",
    "disqualified",
    "unqualified",
  ];

  if (
    disqualifiedTerms.some((term) => normalized.includes(term))
  ) {
    throw new Error(
      "Pemasok tidak memenuhi kualifikasi",
    );
  }
}

/**
 * Memastikan legalitas tidak sudah kedaluwarsa.
 * Tanggal kosong tidak dianggap kedaluwarsa karena
 * SQL mengizinkan legalitas_berlaku_sampai bernilai NULL.
 */
function ensureLegalitasValid(
  legalitasBerlakuSampai: string | null,
): void {
  if (
    legalitasBerlakuSampai &&
    legalitasBerlakuSampai < getJakartaDate()
  ) {
    throw new Error(
      "Legalitas pemasok sudah melewati tanggal berlaku",
    );
  }
}

/**
 * Mengambil daftar RFQ.
 */
export async function getAllRfq(query: unknown = {}) {
  const options = listRfqQuerySchema.parse(query);

  return repository.findAll(
    options as ListRfqOptions,
  );
}

/**
 * Mengambil detail RFQ.
 */
export async function getRfqById(rawId: unknown) {
  const id = rfqIdSchema.parse(rawId);

  const rfq = await repository.findById(id);

  if (!rfq) {
    throw new Error("RFQ tidak ditemukan");
  }

  const [supplier, request] = await Promise.all([
    repository.findPemasok(rfq.pemasok_id),
    repository.findPermintaan(rfq.permintaan_id),
  ]);

  return {
    ...rfq,
    pemasok: supplier,
    permintaan_bahan: request,
  };
}

/**
 * Membuat RFQ dari FPBB yang sudah terverifikasi
 * dan memiliki kebutuhan pembelian.
 */
export async function createRfq(
  input: unknown,
  actorId: number,
) {
  const validatedActorId = requireActorId(actorId);

  const validatedInput = createRfqSchema.parse(
    input,
  ) as CreateRfqInput;

  const [request, supplier, requestDetails] = await Promise.all([
    repository.findPermintaan(validatedInput.permintaan_id),
    repository.findPemasok(validatedInput.pemasok_id),
    repository.findRequestDetails(validatedInput.permintaan_id),
  ]);

  if (!request) {
    throw new Error("Permintaan bahan tidak ditemukan");
  }

  if (request.status !== "Terverifikasi") {
    throw new Error(
      "RFQ hanya dapat dibuat dari FPBB berstatus Terverifikasi",
    );
  }

  if (!supplier) {
    throw new Error("Pemasok tidak ditemukan");
  }

  ensureSupplierActive(supplier.status);

  if (requestDetails.length === 0) {
    throw new Error(
      "FPBB tidak memiliki detail bahan",
    );
  }

  const hasPurchaseRequirement = requestDetails.some(
    (detail) => Number(detail.jumlah_dibeli ?? 0) > 0,
  );

  if (!hasPurchaseRequirement) {
    throw new Error(
      "FPBB tidak memiliki kebutuhan bahan yang harus dibeli",
    );
  }

  const existing = await repository.findByRequestAndSupplier(
    validatedInput.permintaan_id,
    validatedInput.pemasok_id,
  );

  if (existing) {
    throw new Error(
      "RFQ untuk pemasok ini pada FPBB tersebut sudah tersedia",
    );
  }

  return repository.create(
    validatedInput,
    validatedActorId,
  );
}

/**
 * Menandai RFQ sudah dikirim kepada pemasok.
 *
 * Fungsi ini hanya mencatat perubahan status.
 * Pengiriman email atau dokumen RFQ harus dilakukan
 * oleh proses lain yang memang terintegrasi.
 */
export async function markRfqAsSent(rawId: unknown) {
  const id = rfqIdSchema.parse(rawId);

  const existing = await repository.findById(id);

  if (!existing) {
    throw new Error("RFQ tidak ditemukan");
  }

  if (existing.status !== "Draft") {
    throw new Error(
      "Hanya RFQ berstatus Draft yang dapat dikirim",
    );
  }

  const updated = await repository.markSent(id);

  if (!updated) {
    throw new Error(
      "RFQ gagal diperbarui karena statusnya telah berubah",
    );
  }

  return updated;
}

/**
 * Mencatat penawaran yang dikirim pemasok.
 */
export async function recordRfqOffer(
  rawId: unknown,
  input: unknown,
) {
  const id = rfqIdSchema.parse(rawId);

  const validatedInput = receiveOfferSchema.parse(
    input,
  ) as RecordRfqOfferInput;

  const existing = await repository.findById(id);

  if (!existing) {
    throw new Error("RFQ tidak ditemukan");
  }

  if (existing.status !== "Dikirim") {
    throw new Error(
      "Penawaran hanya dapat dicatat setelah RFQ dikirim",
    );
  }

  if (
    existing.tanggal_rfq &&
    validatedInput.tanggal_penawaran < existing.tanggal_rfq
  ) {
    throw new Error(
      "Tanggal penawaran tidak boleh sebelum tanggal RFQ",
    );
  }

  const updated = await repository.receiveOffer(
    id,
    validatedInput,
  );

  if (!updated) {
    throw new Error(
      "Penawaran gagal disimpan karena status RFQ telah berubah",
    );
  }

  return updated;
}

/**
 * Mengevaluasi penawaran pemasok.
 */
export async function evaluateRfq(
  rawId: unknown,
  input: unknown,
) {
  const id = rfqIdSchema.parse(rawId);

  const validatedInput = evaluateRfqSchema.parse(
    input,
  ) as EvaluateRfqInput;

  const existing = await repository.findById(id);

  if (!existing) {
    throw new Error("RFQ tidak ditemukan");
  }

  if (existing.status !== "Penawaran Diterima") {
    throw new Error(
      "RFQ harus menerima penawaran sebelum dievaluasi",
    );
  }

  if (
    existing.nilai_penawaran === null ||
    Number(existing.nilai_penawaran) <= 0
  ) {
    throw new Error(
      "Nilai penawaran belum tersedia atau tidak valid",
    );
  }

  if (
    existing.berlaku_sampai &&
    existing.berlaku_sampai < getJakartaDate()
  ) {
    throw new Error(
      "Penawaran pemasok sudah kedaluwarsa",
    );
  }

  const updated = await repository.evaluate(
    id,
    validatedInput,
  );

  if (!updated) {
    throw new Error(
      "Evaluasi gagal disimpan karena status RFQ telah berubah",
    );
  }

  return updated;
}

/**
 * Memilih pemasok berdasarkan hasil evaluasi.
 *
 * Seluruh RFQ lain pada FPBB yang sama harus sudah
 * dievaluasi atau sudah berstatus Tidak Dipilih.
 *
 * Setelah pemasok dipilih, RFQ lain ditandai Tidak Dipilih.
 */
export async function selectPemasok(
  rawId: unknown,
  input: unknown,
) {
  const id = rfqIdSchema.parse(rawId);

  const validatedInput = selectRfqSchema.parse(
    input,
  ) as SelectRfqInput;

  const selected = await repository.findById(id);

  if (!selected) {
    throw new Error("RFQ tidak ditemukan");
  }

  if (selected.status !== "Dievaluasi") {
    throw new Error(
      "RFQ harus dievaluasi sebelum pemasok dipilih",
    );
  }

  if (
    selected.skor_evaluasi === null ||
    selected.skor_evaluasi === undefined
  ) {
    throw new Error(
      "Skor evaluasi belum tersedia",
    );
  }

  const [supplier, allForRequest] = await Promise.all([
    repository.findPemasok(selected.pemasok_id),
    repository.findByPermintaan(selected.permintaan_id),
  ]);

  if (!supplier) {
    throw new Error("Pemasok tidak ditemukan");
  }

  ensureSupplierActive(supplier.status);
  ensureSupplierQualified(supplier.status_kualifikasi);
  ensureLegalitasValid(supplier.legalitas_berlaku_sampai);

  const alreadySelected = allForRequest.find(
    (item) =>
      item.status === "Dipilih" &&
      item.rfq_id !== id,
  );

  if (alreadySelected) {
    throw new Error(
      "Pemasok lain sudah dipilih untuk FPBB ini",
    );
  }

  const unfinished = allForRequest.filter(
    (item) =>
      item.rfq_id !== id &&
      item.status !== "Dievaluasi" &&
      item.status !== "Tidak Dipilih",
  );

  if (unfinished.length > 0) {
    throw new Error(
      "Semua RFQ untuk FPBB ini harus dievaluasi sebelum pemilihan pemasok",
    );
  }

  const selectedResult = await repository.setSelection(
    id,
    true,
    validatedInput.dasar_pemilihan,
  );

  if (!selectedResult) {
    throw new Error(
      "Pemilihan pemasok gagal karena status RFQ telah berubah",
    );
  }

  for (const other of allForRequest) {
    if (
      other.rfq_id === id ||
      other.status === "Tidak Dipilih"
    ) {
      continue;
    }

    const otherResult = await repository.setSelection(
      other.rfq_id,
      false,
      `Tidak terpilih. Pemasok pada RFQ ${selected.no_rfq ?? selected.rfq_id} dipilih untuk FPBB ini.`,
    );

    if (!otherResult) {
      throw new Error(
        "Pemasok terpilih berhasil disimpan, tetapi terdapat RFQ lain yang gagal diperbarui. Periksa kembali seluruh RFQ pada FPBB ini.",
      );
    }
  }

  return selectedResult;
}