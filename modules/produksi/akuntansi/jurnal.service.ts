import { z } from "zod";

import {
  createJurnalProduksi,
  createJurnalProduksiDetails,
  deleteJurnalProduksi,
  findAllAkunProduksi,
  findAkunProduksiByIds,
  findAllJurnalProduksi,
  findJurnalProduksiDetailTotals,
  findJurnalProduksiById,
  findJurnalProduksiDetails,
  findProductionJournalMapping,
  findProductionJournalMappings,
  findJurnalProduksiBySource,
  markJurnalProduksiPosted,
  replaceJurnalProduksiDetails,
  updateJurnalProduksiDraft,
  upsertProductionJournalMappings,
} from "./jurnal.repository";

import type {
  JurnalProduksiCreateInput,
  JurnalProduksiUpdateInput,
  JurnalProduksiDetailInsert,
  JurnalProduksiListOptions,
  NumericValue,
} from "./jurnal.types";

export class JurnalProduksiValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JurnalProduksiValidationError";
  }
}

export class JurnalProduksiNotFoundError extends Error {
  constructor() {
    super("Jurnal produksi tidak ditemukan.");
    this.name = "JurnalProduksiNotFoundError";
  }
}

export class JurnalProduksiConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JurnalProduksiConflictError";
  }
}

function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [year, month, day] = value.split("-").map(Number);
  const isLeapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [
    31,
    isLeapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];

  return (
    year > 0 &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth[month - 1]
  );
}

export const createJurnalProduksiSchema = z.object({
  tanggal_jurnal: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(isValidCalendarDate, "Tanggal jurnal tidak valid."),
  deskripsi: z.string().trim().min(1).max(500),
  jenis_sumber: z.enum([
    "PRODUKSI_PEMAKAIAN_BAHAN",
    "PRODUKSI_TKL",
    "PRODUKSI_BOP",
    "PRODUKSI_PENYELESAIAN",
    "PRODUKSI_KERUGIAN_ABNORMAL",
  ]),
  sumber_id: z.number().int().positive(),
  details: z
    .array(
      z.object({
        akun_id: z.number().int().positive(),
        debit: z.union([z.number(), z.string()]),
        kredit: z.union([z.number(), z.string()]),
      }),
    )
    .min(2),
});

function requireActorId(actorId: number): number {
  if (!Number.isSafeInteger(actorId) || actorId <= 0) {
    throw new JurnalProduksiValidationError("ID pengguna tidak valid.");
  }

  return actorId;
}

function requireJurnalId(jurnalId: number): number {
  if (!Number.isSafeInteger(jurnalId) || jurnalId <= 0) {
    throw new JurnalProduksiValidationError("ID jurnal tidak valid.");
  }

  return jurnalId;
}

function getTodayJakarta(): string {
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

function toCents(value: NumericValue): number {
  const rawValue = typeof value === "string" ? value.trim() : value.toString();
  const amount = Number(rawValue);

  if (!Number.isFinite(amount) || amount < 0) {
    throw new JurnalProduksiValidationError(
      "Nominal jurnal harus berupa angka tidak negatif.",
    );
  }

  if (amount > Number.MAX_SAFE_INTEGER / 100) {
    throw new JurnalProduksiValidationError("Nominal jurnal terlalu besar.");
  }

  const decimalParts = /^(\d+)(?:\.(\d{1,2}))?$/.exec(rawValue);

  if (!decimalParts) {
    throw new JurnalProduksiValidationError(
      "Nominal jurnal harus memiliki maksimal dua angka desimal.",
    );
  }

  const wholeAmount = Number(decimalParts[1]);
  if (!Number.isSafeInteger(wholeAmount)) {
    throw new JurnalProduksiValidationError("Nominal jurnal terlalu besar.");
  }

  const fraction = Number((decimalParts[2] ?? "").padEnd(2, "0"));
  const cents = wholeAmount * 100 + fraction;

  if (!Number.isSafeInteger(cents)) {
    throw new JurnalProduksiValidationError("Nominal jurnal terlalu besar.");
  }

  return cents;
}

function fromCents(value: number): string {
  return (value / 100).toFixed(2);
}

export async function listJurnalProduksi(options: JurnalProduksiListOptions) {
  const result = await findAllJurnalProduksi(options);
  const details = await findJurnalProduksiDetailTotals(
    result.items.map((item) => item.jurnal_id),
  );
  const totals = new Map<number, number>();
  for (const detail of details) {
    const journalId = Number(detail.jurnal_id);
    totals.set(
      journalId,
      (totals.get(journalId) ?? 0) + Number(detail.debit ?? 0),
    );
  }
  return {
    ...result,
    items: result.items.map((item) => ({
      ...item,
      total_debit: totals.get(item.jurnal_id) ?? 0,
    })),
  };
}

const productionJournalSources = [
  "PRODUKSI_PEMAKAIAN_BAHAN",
  "PRODUKSI_TKL",
  "PRODUKSI_BOP",
  "PRODUKSI_PENYELESAIAN",
  "PRODUKSI_KERUGIAN_ABNORMAL",
] as const;

const productionJournalMappingSchema = z
  .object({
    jenis_sumber: z.enum(productionJournalSources),
    akun_debit_id: z.number().int().positive().nullable(),
    akun_kredit_id: z.number().int().positive().nullable(),
  })
  .refine(
    (mapping) =>
      (mapping.akun_debit_id === null && mapping.akun_kredit_id === null) ||
      (mapping.akun_debit_id !== null &&
        mapping.akun_kredit_id !== null &&
        mapping.akun_debit_id !== mapping.akun_kredit_id),
    "Pemetaan harus mengisi kedua akun berbeda atau mengosongkan keduanya.",
  );

export async function getProductionJournalConfiguration() {
  const [accounts, mappings] = await Promise.all([
    findAllAkunProduksi(),
    findProductionJournalMappings(),
  ]);
  return { accounts, mappings };
}

export async function saveProductionJournalConfiguration(
  input: unknown,
  actorId: number,
) {
  const actor = requireActorId(actorId);
  const parsed = z
    .object({
      mappings: z.array(productionJournalMappingSchema).length(
        productionJournalSources.length,
      ),
    })
    .safeParse(input);

  if (!parsed.success) throw parsed.error;
  const sourceTypes = new Set(
    parsed.data.mappings.map((mapping) => mapping.jenis_sumber),
  );
  if (
    sourceTypes.size !== productionJournalSources.length ||
    productionJournalSources.some((source) => !sourceTypes.has(source))
  ) {
    throw new JurnalProduksiValidationError(
      "Setiap jenis jurnal produksi harus memiliki tepat satu pemetaan.",
    );
  }

  const accountIds = [
    ...new Set(
      parsed.data.mappings.flatMap((mapping) =>
        [mapping.akun_debit_id, mapping.akun_kredit_id].filter(
          (id): id is number => id !== null,
        ),
      ),
    ),
  ];
  const accounts = await findAkunProduksiByIds(accountIds);
  if (accounts.length !== accountIds.length) {
    throw new JurnalProduksiValidationError(
      "Terdapat akun COA yang tidak ditemukan.",
    );
  }

  return upsertProductionJournalMappings(
    parsed.data.mappings.map((mapping) => ({
      ...mapping,
      updated_by: actor,
    })),
  );
}

export async function assertProductionJournalMappingConfigured(
  source: (typeof productionJournalSources)[number],
) {
  const mapping = await findProductionJournalMapping(source);
  if (
    !mapping ||
    mapping.akun_debit_id === null ||
    mapping.akun_kredit_id === null
  ) {
    throw new JurnalProduksiValidationError(
      `Pemetaan akun COA untuk ${source} belum dikonfigurasi.`,
    );
  }

  const accounts = await findAkunProduksiByIds([
    mapping.akun_debit_id,
    mapping.akun_kredit_id,
  ]);
  if (accounts.length !== 2) {
    throw new JurnalProduksiValidationError(
      `Akun COA untuk ${source} tidak lengkap.`,
    );
  }
}

export async function createAutomaticDraftJurnalProduksi(input: {
  tanggal_jurnal: string;
  deskripsi: string;
  jenis_sumber: (typeof productionJournalSources)[number];
  sumber_id: number;
  nominal: number;
  actor_id: number;
}) {
  if (!Number.isFinite(input.nominal) || input.nominal <= 0) {
    throw new JurnalProduksiValidationError(
      "Nominal jurnal otomatis harus lebih dari nol.",
    );
  }

  const mapping = await findProductionJournalMapping(input.jenis_sumber);
  if (
    !mapping ||
    mapping.akun_debit_id === null ||
    mapping.akun_kredit_id === null
  ) {
    throw new JurnalProduksiValidationError(
      `Pemetaan akun COA untuk ${input.jenis_sumber} belum dikonfigurasi.`,
    );
  }

  const existing = await findJurnalProduksiBySource(
    input.jenis_sumber,
    input.sumber_id,
  );
  const journalInput: JurnalProduksiCreateInput = {
    tanggal_jurnal: existing?.tanggal_jurnal ?? input.tanggal_jurnal,
    deskripsi: input.deskripsi,
    jenis_sumber: input.jenis_sumber,
    sumber_id: input.sumber_id,
    details: [
      {
        akun_id: mapping.akun_debit_id,
        debit: input.nominal.toFixed(2),
        kredit: "0.00",
      },
      {
        akun_id: mapping.akun_kredit_id,
        debit: "0.00",
        kredit: input.nominal.toFixed(2),
      },
    ],
  };

  if (existing?.status === "Diposting") {
    const details = await findJurnalProduksiDetails(existing.jurnal_id);
    const expected = journalInput.details;
    const matches =
      details.length === expected.length &&
      expected.every((line) =>
        details.some(
          (detail) =>
            detail.akun_id === line.akun_id &&
            toCents(detail.debit ?? "0") === toCents(line.debit) &&
            toCents(detail.kredit ?? "0") === toCents(line.kredit),
        ),
      );
    if (!matches) {
      throw new JurnalProduksiConflictError(
        "Jurnal otomatis sudah diposting dan tidak dapat disesuaikan dengan perubahan biaya.",
      );
    }
    return { ...existing, details };
  }

  if (existing) {
    const updated = await updateDraftJurnalProduksi(
      existing.jurnal_id,
      journalInput,
    );
    if (!updated) {
      throw new JurnalProduksiConflictError(
        "Jurnal otomatis berubah atau tidak lagi berstatus Draft.",
      );
    }
    return getJurnalProduksiById(existing.jurnal_id);
  }

  return createDraftJurnalProduksi(journalInput, input.actor_id);
}

export async function getJurnalProduksiById(id: number) {
  const jurnalId = requireJurnalId(id);

  const jurnal = await findJurnalProduksiById(jurnalId);

  if (!jurnal) {
    throw new JurnalProduksiNotFoundError();
  }

  const details = await findJurnalProduksiDetails(jurnalId);

  return { ...jurnal, details };
}

export async function postJurnalProduksi(jurnalId: number, actorId: number) {
  const id = requireJurnalId(jurnalId);
  const actor = requireActorId(actorId);
  const jurnal = await findJurnalProduksiById(id);

  if (!jurnal) {
    throw new JurnalProduksiNotFoundError();
  }

  if (jurnal.status !== "Draft") {
    throw new JurnalProduksiConflictError(
      "Hanya jurnal produksi berstatus Draft yang dapat diposting.",
    );
  }

  const details = await findJurnalProduksiDetails(id);

  if (details.length < 2) {
    throw new JurnalProduksiValidationError(
      "Jurnal harus memiliki minimal dua detail untuk diposting.",
    );
  }

  const accountIds = [...new Set(details.map((detail) => detail.akun_id))];
  const accounts = await findAkunProduksiByIds(accountIds);

  if (accounts.length !== accountIds.length) {
    throw new JurnalProduksiValidationError(
      "Terdapat akun jurnal yang tidak ditemukan.",
    );
  }

  let totalDebit = 0;
  let totalKredit = 0;

  for (const detail of details) {
    if (detail.debit === null || detail.kredit === null) {
      throw new JurnalProduksiValidationError(
        "Setiap detail harus memiliki nilai debit dan kredit.",
      );
    }

    const debit = toCents(detail.debit);
    const kredit = toCents(detail.kredit);

    if ((debit > 0 && kredit > 0) || (debit === 0 && kredit === 0)) {
      throw new JurnalProduksiValidationError(
        "Setiap detail harus memiliki debit atau kredit, bukan keduanya.",
      );
    }

    totalDebit += debit;
    totalKredit += kredit;

    if (
      !Number.isSafeInteger(totalDebit) ||
      !Number.isSafeInteger(totalKredit)
    ) {
      throw new JurnalProduksiValidationError(
        "Total nominal jurnal terlalu besar.",
      );
    }
  }

  if (totalDebit !== totalKredit) {
    throw new JurnalProduksiValidationError(
      "Total debit dan kredit jurnal tidak seimbang.",
    );
  }

  const postedJurnal = await markJurnalProduksiPosted(
    id,
    actor,
    getTodayJakarta(),
  );

  if (!postedJurnal) {
    throw new JurnalProduksiConflictError(
      "Jurnal berubah atau tidak lagi berstatus Draft sehingga tidak dapat diposting.",
    );
  }

  return { ...postedJurnal, details };
}

export async function createDraftJurnalProduksi(
  input: JurnalProduksiCreateInput,
  actorId: number,
) {
  const actor = requireActorId(actorId);
  const parsed = createJurnalProduksiSchema.safeParse(input);

  if (!parsed.success) {
    throw parsed.error;
  }

  const detailInputs = parsed.data.details;

  const accountIds = [...new Set(detailInputs.map((item) => item.akun_id))];
  const accounts = await findAkunProduksiByIds(accountIds);

  if (accounts.length !== accountIds.length) {
    throw new JurnalProduksiValidationError(
      "Terdapat akun jurnal yang tidak ditemukan.",
    );
  }

  let totalDebit = 0;
  let totalKredit = 0;

  const details: Omit<JurnalProduksiDetailInsert, "jurnal_id">[] =
    detailInputs.map((item) => {
      const debit = toCents(item.debit);
      const kredit = toCents(item.kredit);

      if ((debit > 0 && kredit > 0) || (debit === 0 && kredit === 0)) {
        throw new JurnalProduksiValidationError(
          "Setiap detail harus memiliki debit atau kredit, bukan keduanya.",
        );
      }

      totalDebit += debit;
      totalKredit += kredit;

      if (
        !Number.isSafeInteger(totalDebit) ||
        !Number.isSafeInteger(totalKredit)
      ) {
        throw new JurnalProduksiValidationError(
          "Total nominal jurnal terlalu besar.",
        );
      }

      return {
        akun_id: item.akun_id,
        debit: fromCents(debit),
        kredit: fromCents(kredit),
      };
    });

  if (totalDebit !== totalKredit) {
    throw new JurnalProduksiValidationError(
      "Total debit dan kredit jurnal tidak seimbang.",
    );
  }

  const jurnal = await createJurnalProduksi({
    tanggal_jurnal: parsed.data.tanggal_jurnal,
    deskripsi: parsed.data.deskripsi,
    jenis_sumber: parsed.data.jenis_sumber,
    sumber_id: parsed.data.sumber_id,
    dibuat_oleh: actor,
  });

  try {
    await createJurnalProduksiDetails(
      details.map((detail) => ({
        ...detail,
        jurnal_id: jurnal.jurnal_id,
      })),
    );
  } catch (error) {
    try {
      await deleteJurnalProduksi(jurnal.jurnal_id);
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "Penyimpanan detail jurnal gagal dan jurnal Draft tidak berhasil dibersihkan.",
      );
    }

    throw error;
  }

  return getJurnalProduksiById(jurnal.jurnal_id);
}

export async function updateDraftJurnalProduksi(
  jurnalId: number,
  input: JurnalProduksiUpdateInput,
) {
  const id = requireJurnalId(jurnalId);
  const parsed = createJurnalProduksiSchema.safeParse(input);

  if (!parsed.success) {
    throw parsed.error;
  }

  const jurnal = await findJurnalProduksiById(id);

  if (!jurnal) {
    throw new JurnalProduksiNotFoundError();
  }

  if (jurnal.status !== "Draft") {
    throw new JurnalProduksiConflictError(
      "Hanya jurnal produksi berstatus Draft yang dapat diubah.",
    );
  }

  const oldDetails = await findJurnalProduksiDetails(id);
  const detailInputs = parsed.data.details;
  const accountIds = [...new Set(detailInputs.map((item) => item.akun_id))];
  const accounts = await findAkunProduksiByIds(accountIds);

  if (accounts.length !== accountIds.length) {
    throw new JurnalProduksiValidationError(
      "Terdapat akun jurnal yang tidak ditemukan.",
    );
  }

  let totalDebit = 0;
  let totalKredit = 0;

  const details: Omit<JurnalProduksiDetailInsert, "jurnal_id">[] =
    detailInputs.map((item) => {
      const debit = toCents(item.debit);
      const kredit = toCents(item.kredit);

      if ((debit > 0 && kredit > 0) || (debit === 0 && kredit === 0)) {
        throw new JurnalProduksiValidationError(
          "Setiap detail harus memiliki debit atau kredit, bukan keduanya.",
        );
      }

      totalDebit += debit;
      totalKredit += kredit;

      if (
        !Number.isSafeInteger(totalDebit) ||
        !Number.isSafeInteger(totalKredit)
      ) {
        throw new JurnalProduksiValidationError(
          "Total nominal jurnal terlalu besar.",
        );
      }

      return {
        akun_id: item.akun_id,
        debit: fromCents(debit),
        kredit: fromCents(kredit),
      };
    });

  if (totalDebit !== totalKredit) {
    throw new JurnalProduksiValidationError(
      "Total debit dan kredit jurnal tidak seimbang.",
    );
  }

  const updated = await updateJurnalProduksiDraft(id, {
    tanggal_jurnal: parsed.data.tanggal_jurnal,
    deskripsi: parsed.data.deskripsi,
    jenis_sumber: parsed.data.jenis_sumber,
    sumber_id: parsed.data.sumber_id,
  });

  if (!updated) {
    throw new JurnalProduksiConflictError(
      "Jurnal berubah atau tidak lagi berstatus Draft sehingga tidak dapat diubah.",
    );
  }

  try {
    await replaceJurnalProduksiDetails(
      id,
      details.map((detail) => ({
        ...detail,
        jurnal_id: id,
      })),
    );
  } catch (error) {
    await updateJurnalProduksiDraft(id, {
      tanggal_jurnal: jurnal.tanggal_jurnal ?? parsed.data.tanggal_jurnal,
      deskripsi: jurnal.deskripsi ?? parsed.data.deskripsi,
      jenis_sumber:
        jurnal.jenis_sumber === "PRODUKSI_PEMAKAIAN_BAHAN" ||
        jurnal.jenis_sumber === "PRODUKSI_TKL" ||
        jurnal.jenis_sumber === "PRODUKSI_BOP" ||
        jurnal.jenis_sumber === "PRODUKSI_PENYELESAIAN" ||
        jurnal.jenis_sumber === "PRODUKSI_KERUGIAN_ABNORMAL"
          ? jurnal.jenis_sumber
          : parsed.data.jenis_sumber,
      sumber_id: jurnal.sumber_id ?? parsed.data.sumber_id,
    });

    await replaceJurnalProduksiDetails(
      id,
      oldDetails.map((detail) => ({
        jurnal_id: id,
        akun_id: detail.akun_id,
        debit: detail.debit === null ? "0.00" : String(detail.debit),
        kredit: detail.kredit === null ? "0.00" : String(detail.kredit),
      })),
    );

    throw error;
  }

  return getJurnalProduksiById(id);
}
