export type EvaluasiStatus =
  | "Draft"
  | "Submitted"
  | "Returned"
  | "Validated_HR";

export interface EvaluasiActor {
  id_user: number;
  id_karyawan: number;
}

export interface EvaluasiKinerja {
  id_evaluasi: number;
  id_karyawan: number;
  id_penilai: number | null;
  id_validator_hr: number | null;
  periode_evaluasi: string;
  skor_kinerja: number | null;
  keterangan_evaluasi: string | null;
  status: EvaluasiStatus;
  catatan_validasi_hr: string | null;
  tgl_dinilai: string | null;
  tgl_disubmit: string | null;
  tgl_divalidasi: string | null;
}

export interface CreateEvaluasiInput {
  id_karyawan: number;
  periode_evaluasi: string;
  skor_kinerja?: number | null;
  keterangan_evaluasi?: string | null;
}

export interface UpdateEvaluasiInput {
  skor_kinerja?: number | null;
  keterangan_evaluasi?: string | null;
}

export interface EvaluasiFilter {
  id_karyawan?: number;
  periode_evaluasi?: string;
  status?: EvaluasiStatus;
  id_atasan?: number;
}
