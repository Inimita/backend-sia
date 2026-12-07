import * as repository from "./audit-trail.repository";

import {
  auditTrailIdSchema,
  createAuditTrailSchema,
  listAuditTrailQuerySchema,
} from "./audit-trail.schema";

import type {
  AuditTrailInsert,
  CreateAuditTrailInput,
  ListAuditTrailOptions,
} from "./audit-trail.types";

const MAX_INTEGER_ID = 2147483647;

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

function getCurrentDateTime(): string {
  const now = new Date();

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );

  return (
    `${values.year}-${values.month}-${values.day}` +
    `T${values.hour}:${values.minute}:${values.second}`
  );
}

/**
 * Mencatat aktivitas audit.
 *
 * pengguna_id dan waktu_aksi tidak diterima dari pengguna.
 * Keduanya ditentukan oleh backend.
 */
export async function createAuditTrail(
  rawInput: unknown,
  actorId: number,
) {
  const penggunaId = requireActorId(actorId);

  const input = createAuditTrailSchema.parse(
    rawInput,
  ) as CreateAuditTrailInput;

  const insert: AuditTrailInsert = {
    ...input,
    pengguna_id: penggunaId,
    waktu_aksi: getCurrentDateTime(),
  };

  return repository.create(insert);
}

/**
 * Mengambil daftar audit dengan filter.
 */
export async function listAuditTrail(
  rawQuery: unknown = {},
) {
  const options = listAuditTrailQuerySchema.parse(
    rawQuery,
  );

  return repository.findAll(
    options as ListAuditTrailOptions,
  );
}

/**
 * Mengambil satu rekaman audit.
 */
export async function getAuditTrailById(
  rawId: unknown,
) {
  const id = auditTrailIdSchema.parse(rawId);

  const result = await repository.findById(id);

  if (!result) {
    throw new Error("Rekaman audit tidak ditemukan");
  }

  return result;
}