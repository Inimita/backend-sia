export interface EvaluasiKinerja {
  id_evaluasi: number;
  id_karyawan: number;
  periode_evaluasi: string;
  skor_kinerja: number | null;
  keterangan_evaluasi: string | null;
}

export interface CreateEvaluasiInput {
  id_karyawan: number;
  periode_evaluasi: string;
  skor_kinerja?: number | null;
  keterangan_evaluasi?: string | null;
}

export interface UpdateEvaluasiInput {
  periode_evaluasi?: string;
  skor_kinerja?: number | null;
  keterangan_evaluasi?: string | null;
}

export interface EvaluasiFilter {
  id_karyawan?: number;
  periode_evaluasi?: string;
}