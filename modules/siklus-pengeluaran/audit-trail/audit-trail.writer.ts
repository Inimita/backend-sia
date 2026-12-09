
import { createAuditTrail } from "./audit-trail.service";

type AuditActionInput = {
  nama_tabel: string;
  rekaman_id: number;
  aksi: string;
  actorId: number;
  nilai_lama?: unknown;
  nilai_baru?: unknown;
  alasan?: string | null;
};

function serializeAuditValue(
  value: unknown,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value === "string") {
    return value;
  }

  const serialized = JSON.stringify(value);

  return serialized === undefined
    ? null
    : serialized;
}

/**
 * Menulis audit trail untuk aktivitas bisnis.
 *
 * Identitas pengguna berasal dari autentikasi server,
 * bukan dari request body.
 *
 * Kegagalan audit dicatat di log server dan tidak
 * membatalkan proses bisnis yang sudah berhasil disimpan.
 */
export async function writeAuditTrail(
  input: AuditActionInput,
): Promise<void> {
  try {
    await createAuditTrail(
      {
        nama_tabel: input.nama_tabel,
        rekaman_id: input.rekaman_id,
        aksi: input.aksi,
        nilai_lama: serializeAuditValue(
          input.nilai_lama,
        ),
        nilai_baru: serializeAuditValue(
          input.nilai_baru,
        ),
        alasan: input.alasan ?? null,
      },
      input.actorId,
    );
  } catch (error) {
    console.error(
      "[AUDIT_TRAIL_WRITE_FAILED]",
      {
        nama_tabel: input.nama_tabel,
        rekaman_id: input.rekaman_id,
        aksi: input.aksi,
        error,
      },
    );
  }
}
