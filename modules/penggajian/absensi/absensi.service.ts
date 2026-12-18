import * as repository from "./absensi.repository";
import {
  autoRekapSchema,
  createAbsensiSchema,
  verifyAbsensiSchema,
  createCutiSchema,
  createLemburSchema,
  approvalActionSchema,
  rekapAbsensiSchema,
  verifyRekapSchema,
} from "./absensi.schema";
import type { AbsensiFilter } from "./absensi.types";

// ── ABSENSI ──────────────────────────────────────────────

export async function getAllAbsensi(filters?: AbsensiFilter) {
  return repository.findAllAbsensi(filters);
}

export async function getAbsensiById(id: number) {
  const data = await repository.findAbsensiById(id);
  if (!data) throw new Error("Data absensi tidak ditemukan");
  return data;
}

export async function createAbsensi(input: unknown) {
  const validated = createAbsensiSchema.parse(input);
  return repository.createAbsensi(validated);
}

export async function verifyAbsensi(id: number, input: unknown) {
  const validated = verifyAbsensiSchema.parse(input);
  const existing = await repository.findAbsensiById(id);
  if (!existing) throw new Error("Data absensi tidak ditemukan");

  return repository.updateStatusVerifikasiAbsensi(
    id,
    validated.status_verifikasi
  );
}

// ── CUTI / IZIN ──────────────────────────────────────────

export async function getAllCuti(idKaryawan?: number) {
  return repository.findAllCuti(idKaryawan);
}

export async function createCuti(input: unknown) {
  const validated = createCutiSchema.parse(input);
  return repository.createCuti(validated);
}

export async function processCutiApproval(id: number, input: unknown) {
  const validated = approvalActionSchema.parse(input);
  const existing = await repository.findCutiById(id);
  if (!existing) throw new Error("Data cuti/izin tidak ditemukan");
  if (existing.status_persetujuan !== "Menunggu") {
    throw new Error("Pengajuan cuti/izin sudah diproses sebelumnya");
  }

  return repository.updateStatusCuti(id, validated.status_persetujuan);
}

// ── LEMBUR ───────────────────────────────────────────────

export async function getAllLembur(idKaryawan?: number) {
  return repository.findAllLembur(idKaryawan);
}

export async function createLembur(input: unknown) {
  const validated = createLemburSchema.parse(input);
  return repository.createLembur(validated);
}

export async function processLemburApproval(id: number, input: unknown) {
  const validated = approvalActionSchema.parse(input);
  const existing = await repository.findLemburById(id);
  if (!existing) throw new Error("Data lembur tidak ditemukan");
  if (existing.status_persetujuan !== "Menunggu") {
    throw new Error("Pengajuan lembur sudah diproses sebelumnya");
  }

  return repository.updateStatusLembur(id, validated.status_persetujuan);
}
// ── REKAP ABSENSI & LEMBUR BULANAN (input dari aplikasi) ──

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function periodeRange(bulan: number, tahun: number) {
  const last = new Date(Date.UTC(tahun, bulan, 0)).getUTCDate();
  return {
    start: `${tahun}-${pad2(bulan)}-01`,
    end: `${tahun}-${pad2(bulan)}-${pad2(last)}`,
    last,
  };
}

function addHours(start: string, hours: number) {
  const [h, m] = start.split(":").map(Number);
  const total = h * 60 + m + Math.round(hours * 60);
  return `${pad2(Math.floor(total / 60) % 24)}:${pad2(total % 60)}`;
}

// Menyimpan rekap satu karyawan untuk satu periode: jam kerja dipecah menjadi
// absensi harian (Senin-Jumat lebih dulu, lalu Sabtu bila perlu) dan jam lembur
// dicatat sebagai satu SPKL. Rekap yang belum diverifikasi boleh diinput ulang.
export async function saveRekapBulanan(input: unknown) {
  const v = rekapAbsensiSchema.parse(input);
  const { start, end, last } = periodeRange(v.bulan, v.tahun);

  const [absensiLama, lemburLama] = await Promise.all([
    repository.findAbsensiPeriode(v.id_karyawan, start, end),
    repository.findLemburPeriode(v.id_karyawan, start, end),
  ]);
  if (absensiLama.some((a) => a.status_verifikasi === "Terverifikasi")) {
    throw new Error("Absensi periode ini sudah diverifikasi dan tidak dapat diubah");
  }
  if (lemburLama.some((l) => l.status_persetujuan === "Disetujui")) {
    throw new Error("Lembur periode ini sudah disetujui dan tidak dapat diubah");
  }

  const weekdays: string[] = [];
  const saturdays: string[] = [];
  for (let d = 1; d <= last; d += 1) {
    const date = new Date(Date.UTC(v.tahun, v.bulan - 1, d));
    const day = date.getUTCDay();
    const iso = `${v.tahun}-${pad2(v.bulan)}-${pad2(d)}`;
    if (day >= 1 && day <= 5) weekdays.push(iso);
    else if (day === 6) saturdays.push(iso);
  }

  const hariKerja = Math.ceil(v.jam_kerja / v.jam_per_hari);
  const tanggalKerja = [...weekdays, ...saturdays].slice(0, hariKerja).sort();
  if (tanggalKerja.length < hariKerja) {
    throw new Error(
      `Jam kerja ${v.jam_kerja} jam melebihi kapasitas hari kerja periode ini (${tanggalKerja.length} hari × ${v.jam_per_hari} jam)`
    );
  }

  await repository.deleteAbsensiByIds(absensiLama.map((a) => a.id_absensi));
  await repository.deleteLemburByIds(lemburLama.map((l) => l.id_lembur));

  let idLembur: number | null = null;
  const tanggalLembur = tanggalKerja[tanggalKerja.length - 1];
  if (v.jam_lembur > 0) {
    const lembur = await repository.createLembur({
      id_karyawan: v.id_karyawan,
      no_spkl: `SPKL-${v.tahun}${pad2(v.bulan)}-${String(v.id_karyawan).padStart(4, "0")}`,
      tanggal: tanggalLembur,
      jenis_hari: v.jenis_hari_lembur,
      jam_mulai: "17:00",
      jam_selesai: addHours("17:00", Math.min(v.jam_lembur, 6.98)),
      durasi_jam: v.jam_lembur,
    });
    idLembur = Number(lembur.id_lembur);
  }

  let sisaJam = v.jam_kerja;
  const rows = tanggalKerja.map((tanggal) => {
    const jam = Math.min(v.jam_per_hari, sisaJam);
    sisaJam -= jam;
    return {
      id_karyawan: v.id_karyawan,
      id_lembur: tanggal === tanggalLembur ? idLembur : null,
      tanggal,
      shift_kerja: v.shift_kerja,
      jam_masuk: "08:00",
      // jam kerja + 1 jam istirahat
      jam_keluar: addHours("08:00", jam + 1),
      status_kehadiran: "Hadir",
      menit_terlambat: 0,
    };
  });
  await repository.insertAbsensiBulk(rows);

  return {
    id_karyawan: v.id_karyawan,
    bulan: v.bulan,
    tahun: v.tahun,
    hari_hadir: rows.length,
    jam_kerja: v.jam_kerja,
    jam_lembur: v.jam_lembur,
    id_lembur: idLembur,
  };
}

// Verifikasi rekap satu periode: semua absensi diverifikasi dan SPKL lembur
// pada periode yang sama ikut disetujui (atau ditolak).
export async function verifyRekapBulanan(input: unknown) {
  const v = verifyRekapSchema.parse(input);
  const { start, end } = periodeRange(v.bulan, v.tahun);
  const [absensi, lembur] = await Promise.all([
    repository.findAbsensiPeriode(v.id_karyawan, start, end),
    repository.findLemburPeriode(v.id_karyawan, start, end),
  ]);
  if (absensi.length === 0) {
    throw new Error("Belum ada absensi untuk periode ini");
  }

  await repository.setVerifikasiAbsensiByIds(
    absensi.map((a) => a.id_absensi),
    v.status_verifikasi
  );
  await repository.setStatusLemburByIds(
    lembur.filter((l) => l.status_persetujuan === "Menunggu").map((l) => l.id_lembur),
    v.status_verifikasi === "Terverifikasi" ? "Disetujui" : "Ditolak"
  );

  return { absensi: absensi.length, lembur: lembur.length, status_verifikasi: v.status_verifikasi };
}


/**
 * Absensi & lembur otomatis: setiap karyawan aktif diberi jam kerja standar
 * (hari kerja Senin–Jumat × jam per hari). Lembur memakai SPKL yang sudah
 * tercatat pada periode tersebut, bila ada. Rekap yang sudah diverifikasi
 * tidak disentuh.
 */
export async function autoRekapBulanan(input: unknown) {
  const v = autoRekapSchema.parse(input);
  const { start, end, last } = periodeRange(v.bulan, v.tahun);

  let hariKerja = 0;
  for (let d = 1; d <= last; d += 1) {
    const day = new Date(Date.UTC(v.tahun, v.bulan - 1, d)).getUTCDay();
    if (day >= 1 && day <= 5) hariKerja += 1;
  }
  const jamKerjaStandar = hariKerja * v.jam_per_hari;

  const karyawan = await repository.findKaryawanAktif();
  const hasil: { id_karyawan: number; nama: string; jam_kerja: number; jam_lembur: number }[] = [];
  const dilewati: { id_karyawan: number; nama: string; alasan: string }[] = [];

  for (const k of karyawan) {
    const id = Number(k.id_karyawan);
    const nama = String(k.nama_karyawan ?? `Karyawan #${id}`);
    if (k.tanggal_masuk && String(k.tanggal_masuk) > end) {
      dilewati.push({ id_karyawan: id, nama, alasan: "Belum masuk kerja pada periode ini" });
      continue;
    }
    const [absensiLama, lemburLama] = await Promise.all([
      repository.findAbsensiPeriode(id, start, end),
      repository.findLemburPeriode(id, start, end),
    ]);
    if (absensiLama.some((a) => a.status_verifikasi === "Terverifikasi")) {
      dilewati.push({ id_karyawan: id, nama, alasan: "Absensi sudah diverifikasi" });
      continue;
    }
    if (lemburLama.some((l) => l.status_persetujuan === "Disetujui")) {
      dilewati.push({ id_karyawan: id, nama, alasan: "Lembur sudah disetujui" });
      continue;
    }
    const jamLembur = lemburLama.reduce(
      (sum, l) => sum + Number(l.durasi_jam ?? 0),
      0,
    );
    try {
      await saveRekapBulanan({
        id_karyawan: id,
        bulan: v.bulan,
        tahun: v.tahun,
        jam_kerja: jamKerjaStandar,
        jam_lembur: Math.min(jamLembur, 120),
        jam_per_hari: v.jam_per_hari,
        shift_kerja: v.shift_kerja,
      });
      hasil.push({ id_karyawan: id, nama, jam_kerja: jamKerjaStandar, jam_lembur: jamLembur });
    } catch (error) {
      dilewati.push({
        id_karyawan: id,
        nama,
        alasan: error instanceof Error ? error.message : "Gagal menyimpan",
      });
    }
  }

  return {
    bulan: v.bulan,
    tahun: v.tahun,
    hari_kerja: hariKerja,
    jam_kerja_standar: jamKerjaStandar,
    tersimpan: hasil,
    dilewati,
  };
}
