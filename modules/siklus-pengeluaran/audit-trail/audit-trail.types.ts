export interface CreateAuditTrailInput {
  nama_tabel: string | null;
  rekaman_id: number | null;
  aksi: string | null;
  nilai_lama: string | null;
  nilai_baru: string | null;
  alasan: string | null;
}

export interface AuditTrailRecord {
  audit_id: number;
  nama_tabel: string | null;
  rekaman_id: number | null;
  aksi: string | null;
  nilai_lama: string | null;
  nilai_baru: string | null;
  alasan: string | null;
  pengguna_id: number;
  waktu_aksi: string | null;
}

export interface AuditTrailInsert extends CreateAuditTrailInput {
  pengguna_id: number;
  waktu_aksi: string;
}

export interface ListAuditTrailOptions {
  nama_tabel?: string;
  rekaman_id?: number;
  pengguna_id?: number;
  aksi?: string;
  tanggal_mulai?: string;
  tanggal_akhir?: string;
  limit: number;
  cursor?: number;
}