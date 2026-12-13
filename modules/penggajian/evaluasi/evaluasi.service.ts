import * as repository from "./evaluasi.repository";
import {
  createEvaluasiSchema,
  updateEvaluasiSchema,
  returnEvaluasiSchema,
  validateEvaluasiSchema,
} from "./evaluasi.schema";
import type { EvaluasiActor, EvaluasiFilter } from "./evaluasi.types";

export class EvaluasiForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvaluasiForbiddenError";
  }
}

export async function resolveValidatorKaryawan(idUser: number): Promise<EvaluasiActor> {
  const karyawan = await repository.findKaryawanByUserId(idUser);
  if (!karyawan) {
    throw new EvaluasiForbiddenError(
      "Akun validator HR belum terhubung dengan data karyawan."
    );
  }
  return {
    id_user: idUser,
    id_karyawan: karyawan.id_karyawan,
  };
}

export async function getAllEvaluasiForActor(
  actor: EvaluasiActor,
  isHrValidator: boolean,
  filters?: EvaluasiFilter
) {
  if (isHrValidator) {
    return repository.findAll(filters);
  }

  return repository.findAll({
    ...filters,
    id_atasan: actor.id_karyawan,
  });
}

export async function getSubordinatesContextForActor(
  actor: EvaluasiActor,
  isHrValidator: boolean
) {
  const bawahan = await repository.findSubordinatesByAtasanId(actor.id_karyawan);
  return {
    actor: {
      id_user: actor.id_user,
      id_karyawan: actor.id_karyawan,
      is_hr_validator: isHrValidator,
    },
    bawahan,
  };
}

export async function getEvaluasiByIdForActor(
  id: number,
  actor: EvaluasiActor,
  isHrValidator: boolean
) {
  const data = await repository.findById(id);
  if (!data) throw new Error("Data evaluasi kinerja tidak ditemukan");

  if (!isHrValidator) {
    const idAtasan = (data.karyawan as { id_atasan?: number | null } | null)?.id_atasan;
    if (idAtasan !== actor.id_karyawan) {
      throw new EvaluasiForbiddenError(
        "Anda hanya dapat melihat evaluasi bawahan langsung Anda."
      );
    }
  }

  return data;
}

function assertOriginalDirectSupervisor(
  existing: {
    id_penilai?: number | null;
    karyawan?: { id_atasan?: number | null } | null;
  },
  actor: EvaluasiActor
) {
  if (
    existing.id_penilai !== actor.id_karyawan ||
    existing.karyawan?.id_atasan !== actor.id_karyawan
  ) {
    throw new EvaluasiForbiddenError(
      "Hanya penilai asli yang masih menjadi atasan langsung yang dapat mengakses aksi ini."
    );
  }
}

export async function createEvaluasi(actor: EvaluasiActor, input: unknown) {
  const validated = createEvaluasiSchema.parse(input);

  if (validated.id_karyawan === actor.id_karyawan) {
    throw new EvaluasiForbiddenError(
      "Atasan tidak diperbolehkan menilai dirinya sendiri."
    );
  }

  const targetKaryawan = await repository.findKaryawanById(validated.id_karyawan);
  if (!targetKaryawan) {
    throw new Error("Data karyawan target tidak ditemukan");
  }

  if (targetKaryawan.id_atasan !== actor.id_karyawan) {
    throw new EvaluasiForbiddenError(
      "Anda bukan atasan langsung dari karyawan ini."
    );
  }

  const duplicate = await repository.findByKaryawanAndPeriode(
    validated.id_karyawan,
    validated.periode_evaluasi
  );
  if (duplicate) {
    throw new Error("Evaluasi kinerja karyawan untuk periode tersebut sudah ada");
  }

  const createdId = await repository.createAtomic({
    p_id_aktor_user: actor.id_user,
    p_id_aktor_karyawan: actor.id_karyawan,
    p_id_karyawan: validated.id_karyawan,
    p_periode_evaluasi: validated.periode_evaluasi,
    p_skor_kinerja: validated.skor_kinerja ?? null,
    p_keterangan_evaluasi: validated.keterangan_evaluasi ?? null,
  });

  return repository.findById(createdId);
}

export async function updateEvaluasi(
  id: number,
  actor: EvaluasiActor,
  input: unknown
) {
  const validated = updateEvaluasiSchema.parse(input);
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Data evaluasi kinerja tidak ditemukan");

  assertOriginalDirectSupervisor(existing, actor);

  if (existing.status !== "Draft" && existing.status !== "Returned") {
    throw new Error(
      `Evaluasi dengan status ${existing.status} tidak dapat diubah`
    );
  }

  await repository.updateAtomic({
    p_id_aktor_user: actor.id_user,
    p_id_aktor_karyawan: actor.id_karyawan,
    p_id_evaluasi: id,
    p_set_skor_kinerja: validated.skor_kinerja !== undefined,
    p_skor_kinerja: validated.skor_kinerja ?? null,
    p_set_keterangan_evaluasi: validated.keterangan_evaluasi !== undefined,
    p_keterangan_evaluasi: validated.keterangan_evaluasi ?? null,
  });

  return repository.findById(id);
}

export async function submitEvaluasi(id: number, actor: EvaluasiActor) {
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Data evaluasi kinerja tidak ditemukan");

  assertOriginalDirectSupervisor(existing, actor);

  if (existing.status !== "Draft" && existing.status !== "Returned") {
    throw new Error(
      "Hanya evaluasi berstatus Draft atau Returned yang dapat disubmit"
    );
  }

  if (existing.skor_kinerja === null || existing.skor_kinerja === undefined) {
    throw new Error("Skor kinerja wajib diisi sebelum evaluasi disubmit ke HR");
  }

  await repository.transitionStatusAtomic({
    p_id_aktor_user: actor.id_user,
    p_id_aktor_karyawan: actor.id_karyawan,
    p_id_evaluasi: id,
    p_aksi: "SUBMIT",
  });

  return repository.findById(id);
}

export async function returnEvaluasi(
  id: number,
  actor: EvaluasiActor,
  input: unknown
) {
  const validated = returnEvaluasiSchema.parse(input);
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Data evaluasi kinerja tidak ditemukan");

  if (existing.id_karyawan === actor.id_karyawan) {
    throw new EvaluasiForbiddenError(
      "Validator tidak diperbolehkan mengembalikan evaluasi miliknya sendiri."
    );
  }

  if (existing.status !== "Submitted") {
    throw new Error(
      "Hanya evaluasi berstatus Submitted yang dapat dikembalikan oleh HR"
    );
  }

  await repository.transitionStatusAtomic({
    p_id_aktor_user: actor.id_user,
    p_id_aktor_karyawan: actor.id_karyawan,
    p_id_evaluasi: id,
    p_aksi: "RETURN",
    p_catatan: validated.catatan,
  });

  return repository.findById(id);
}

export async function validateEvaluasi(
  id: number,
  actor: EvaluasiActor,
  input: unknown
) {
  const validated = validateEvaluasiSchema.parse(input ?? {});
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Data evaluasi kinerja tidak ditemukan");

  if (existing.id_karyawan === actor.id_karyawan) {
    throw new EvaluasiForbiddenError(
      "Validator tidak diperbolehkan memvalidasi evaluasi miliknya sendiri."
    );
  }

  if (existing.status !== "Submitted") {
    throw new Error(
      "Hanya evaluasi berstatus Submitted yang dapat divalidasi oleh HR"
    );
  }

  await repository.transitionStatusAtomic({
    p_id_aktor_user: actor.id_user,
    p_id_aktor_karyawan: actor.id_karyawan,
    p_id_evaluasi: id,
    p_aksi: "VALIDATE",
    p_catatan: validated.catatan ?? null,
  });

  return repository.findById(id);
}

export async function deleteEvaluasi(id: number, actor: EvaluasiActor) {
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Data evaluasi kinerja tidak ditemukan");

  assertOriginalDirectSupervisor(existing, actor);

  if (existing.status !== "Draft") {
    throw new Error("Hanya evaluasi berstatus Draft yang dapat dihapus");
  }

  const used = await repository.isUsedInPenggajian(id);
  if (used) {
    throw new Error(
      "Evaluasi kinerja tidak bisa dihapus karena sudah terhubung ke data penggajian"
    );
  }

  await repository.deleteAtomic({
    p_id_aktor_user: actor.id_user,
    p_id_aktor_karyawan: actor.id_karyawan,
    p_id_evaluasi: id,
  });

  return { id_evaluasi: id };
}
