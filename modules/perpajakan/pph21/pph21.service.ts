
import {
  getKategoriTER,
  getPTKPTahunan,
  hitungBiayaJabatan,
  hitungPPh21Pasal17,
  bulatkanPKP,
  isJenisPotonganPPh21,
  isValidISODate,
} from "./pph21.utils";
import {
  createPembayaranPPh21Atomic,
  findPembayaranPPh21,
  findPembayaranPPh21ById,
  findPotonganPPh21ByPeriode,
  findTarifTER,
  lunasiPembayaranPPh21Atomic,
  type PembayaranPPh21Row,
} from "./pph21.repository";
import {
  createPembayaranPPh21Schema,
  laporanPPh21QuerySchema,
  updatePembayaranPPh21Schema,
} from "./pph21.schema";

interface HitungPPh21BulananParams {
  statusPTKP: string | null | undefined;
  penghasilanBruto: number;
  tanggalPerhitungan: string;
  lookupTarifFn?: typeof findTarifTER;
}

export type KondisiKewajibanSubjektif =
  | "SUBJEK_PAJAK_PENUH"
  | "MULAI_SETELAH_JANUARI"
  | "BERAKHIR_SEBELUM_DESEMBER";

export interface HitungPPh21MasaTerakhirParams {
  statusPTKP: string | null | undefined;
  penghasilanBrutoSetahun: number;
  iuranPensiunSetahun?: number;
  jumlahBulanKerja?: number;
  kondisiKewajibanSubjektif?: KondisiKewajibanSubjektif;
  pph21DipotongSebelumnya?: number;
}

export async function hitungPPh21Bulanan({
  statusPTKP,
  penghasilanBruto,
  tanggalPerhitungan,
  lookupTarifFn = findTarifTER,
}: HitungPPh21BulananParams) {
  if (!Number.isFinite(penghasilanBruto) || penghasilanBruto < 0) {
    throw new Error("Penghasilan bruto tidak valid.");
  }

  if (!isValidISODate(tanggalPerhitungan)) {
    throw new Error(`Format tanggal perhitungan tidak valid: ${tanggalPerhitungan}`);
  }

  const kategori = getKategoriTER(statusPTKP);

  const tarif = await lookupTarifFn(
    kategori,
    penghasilanBruto,
    tanggalPerhitungan
  );

  const jumlahPajakMentah = (penghasilanBruto * tarif.persentase_ter) / 100;
  const jumlahPajak = Math.round(jumlahPajakMentah);

  return {
    metode: "TER_BULANAN" as const,
    kategori_ter: kategori,
    id_detail_ter: tarif.id_detail_ter,
    persentase_ter: tarif.persentase_ter,
    dasar_pengenaan_pajak: penghasilanBruto,
    jumlah_pajak_mentah: jumlahPajakMentah,
    jumlah_pajak: jumlahPajak,
  };
}

/**
 * Penghitungan PPh 21 Masa Pajak Terakhir (Desember atau bulan berhenti kerja)
 * berdasarkan PP 58/2023 & PMK 168/2023 menggunakan tarif progresif Pasal 17 UU PPh.
 */
export function hitungPPh21MasaTerakhir({
  statusPTKP,
  penghasilanBrutoSetahun,
  iuranPensiunSetahun = 0,
  jumlahBulanKerja = 12,
  kondisiKewajibanSubjektif = "SUBJEK_PAJAK_PENUH",
  pph21DipotongSebelumnya = 0,
}: HitungPPh21MasaTerakhirParams) {
  if (!Number.isFinite(penghasilanBrutoSetahun) || penghasilanBrutoSetahun < 0) {
    throw new Error("Penghasilan bruto setahun tidak valid.");
  }
  if (!Number.isFinite(iuranPensiunSetahun) || iuranPensiunSetahun < 0) {
    throw new Error("Iuran pensiun/JHT/JP tahunan tidak valid.");
  }
  if (!Number.isInteger(jumlahBulanKerja) || jumlahBulanKerja < 1 || jumlahBulanKerja > 12) {
    throw new Error("Jumlah bulan kerja harus bilangan bulat antara 1 sampai 12.");
  }
  if (!Number.isFinite(pph21DipotongSebelumnya) || pph21DipotongSebelumnya < 0) {
    throw new Error("Kredit pajak PPh 21 sebelumnya tidak valid.");
  }

  const biayaJabatan = hitungBiayaJabatan(
    penghasilanBrutoSetahun,
    jumlahBulanKerja
  );
  const penghasilanNetoSetahun = Math.max(
    0,
    penghasilanBrutoSetahun - biayaJabatan - iuranPensiunSetahun
  );
  const ptkpSetahun = getPTKPTahunan(statusPTKP);

  const perluAnnualisasi =
    (kondisiKewajibanSubjektif === "MULAI_SETELAH_JANUARI" ||
      kondisiKewajibanSubjektif === "BERAKHIR_SEBELUM_DESEMBER") &&
    jumlahBulanKerja < 12;
  const penghasilanNetoDisetahunkan = perluAnnualisasi
    ? Math.round((penghasilanNetoSetahun * 12) / jumlahBulanKerja)
    : penghasilanNetoSetahun;

  const pkpSetahun = bulatkanPKP(
    Math.max(0, penghasilanNetoDisetahunkan - ptkpSetahun)
  );
  const pph21Disetahunkan = hitungPPh21Pasal17(pkpSetahun);
  const pph21TerutangSetahun = perluAnnualisasi
    ? Math.round((pph21Disetahunkan * jumlahBulanKerja) / 12)
    : pph21Disetahunkan;
  const jumlahPajak = Math.round(pph21TerutangSetahun - pph21DipotongSebelumnya);

  const statusRekonsiliasi =
    jumlahPajak > 0
      ? ("KURANG_POTONG" as const)
      : jumlahPajak < 0
      ? ("LEBIH_POTONG" as const)
      : ("NIHIL" as const);

  return {
    metode: "PASAL_17_REKONSILIASI" as const,
    kondisi_kewajiban_subjektif: kondisiKewajibanSubjektif,
    metode_bagian_tahun: perluAnnualisasi
      ? ("DISESUAIKAN_SETAHUN" as const)
      : ("AKTUAL_BAGIAN_TAHUN" as const),
    penghasilan_bruto_setahun: penghasilanBrutoSetahun,
    biaya_jabatan: biayaJabatan,
    iuran_pensiun_setahun: iuranPensiunSetahun,
    penghasilan_neto_setahun: penghasilanNetoSetahun,
    penghasilan_neto_disetahunkan: penghasilanNetoDisetahunkan,
    ptkp_setahun: ptkpSetahun,
    pkp_setahun: pkpSetahun,
    pph21_terutang_setahun: pph21TerutangSetahun,
    kredit_pajak_sebelumnya: pph21DipotongSebelumnya,
    jumlah_pajak: jumlahPajak,
    status_rekonsiliasi: statusRekonsiliasi,
  };
}

// ── PEMBAYARAN / SETORAN PPh 21 ───────────────────────────

async function hitungTotalPPh21DipotongPeriode(
  tahunPeriode: number,
  bulanPeriode: number
) {
  const rows = await findPotonganPPh21ByPeriode({
    tahun_periode: tahunPeriode,
    bulan_periode: bulanPeriode,
  });

  let totalDipotong = 0;
  let jumlahKaryawanTerpotong = 0;

  for (const row of rows) {
    const pphRow = (row.potongan ?? [])
      .filter((p) => isJenisPotonganPPh21(p.jenis))
      .reduce((sum, p) => sum + Number(p.jumlah ?? 0), 0);
    totalDipotong += pphRow;
    if (pphRow > 0) {
      jumlahKaryawanTerpotong += 1;
    }
  }

  return { totalDipotong, jumlahKaryawanTerpotong };
}

export async function getAllPembayaranPPh21(filters?: {
  tahun_periode?: number;
  bulan_periode?: number;
  status?: string;
}) {
  return findPembayaranPPh21(filters);
}

export async function createPembayaranPPh21(
  input: unknown,
  actorUserId?: number | null,
  approverUserId?: number | null
) {
  const validated = createPembayaranPPh21Schema.parse(input);
  const effectiveStatus =
    validated.status ??
    (validated.nominal_pembayaran > 0 ? "SUDAH_DIBAYAR" : "BELUM_DIBAYAR");

  const { totalDipotong } = await hitungTotalPPh21DipotongPeriode(
    validated.tahun_periode,
    validated.bulan_periode
  );

  const existingPayments = await findPembayaranPPh21({
    tahun_periode: validated.tahun_periode,
    bulan_periode: validated.bulan_periode,
  });

  const sudahDisetor = existingPayments
    .filter((p) => p.status === "SUDAH_DIBAYAR")
    .reduce((sum, p) => sum + Number(p.nominal_pembayaran ?? 0), 0);

  const sisaBelumDisetor = Math.max(0, totalDipotong - sudahDisetor);

  if (effectiveStatus === "SUDAH_DIBAYAR") {
    if (totalDipotong <= 0) {
      throw new Error(
        `Tidak ada kewajiban PPh 21 terutang pada periode ${validated.bulan_periode}/${validated.tahun_periode}.`
      );
    }
    if (validated.nominal_pembayaran > sisaBelumDisetor) {
      throw new Error(
        `Nominal pembayaran (Rp${validated.nominal_pembayaran}) melebihi sisa PPh 21 yang belum disetor (Rp${sisaBelumDisetor}).`
      );
    }
  }

  return createPembayaranPPh21Atomic({
    bulan_periode: validated.bulan_periode,
    tahun_periode: validated.tahun_periode,
    nominal_pembayaran:
      effectiveStatus === "SUDAH_DIBAYAR" ? validated.nominal_pembayaran : 0,
    tanggal_pembayaran: validated.tanggal_pembayaran ?? null,
    nomor_referensi: validated.nomor_referensi ?? null,
    status: effectiveStatus,
    catatan: validated.catatan ?? null,
    created_by: actorUserId ?? null,
    disetujui_oleh:
      effectiveStatus === "SUDAH_DIBAYAR" ? approverUserId ?? null : null,
  });
}

export async function lunasiPembayaranPPh21(
  id: number,
  input: unknown,
  approverUserId?: number | null
) {
  const validated = updatePembayaranPPh21Schema.parse(input);
  const existing = await findPembayaranPPh21ById(id);

  if (!existing) {
    throw new Error("Data pembayaran PPh 21 tidak ditemukan.");
  }

  if (existing.status === "SUDAH_DIBAYAR") {
    throw new Error("Pembayaran PPh 21 ini sudah berstatus SUDAH_DIBAYAR.");
  }

  const { totalDipotong } = await hitungTotalPPh21DipotongPeriode(
    existing.tahun_periode,
    existing.bulan_periode
  );

  const existingPayments = await findPembayaranPPh21({
    tahun_periode: existing.tahun_periode,
    bulan_periode: existing.bulan_periode,
  });

  const sudahDisetor = existingPayments
    .filter((p) => p.status === "SUDAH_DIBAYAR")
    .reduce((sum, p) => sum + Number(p.nominal_pembayaran ?? 0), 0);

  const sisaBelumDisetor = Math.max(0, totalDipotong - sudahDisetor);
  if (totalDipotong <= 0) {
    throw new Error(
      `Tidak ada kewajiban PPh 21 terutang pada periode ${existing.bulan_periode}/${existing.tahun_periode}.`
    );
  }
  if (validated.nominal_pembayaran > sisaBelumDisetor) {
    throw new Error(
      `Nominal pembayaran (Rp${validated.nominal_pembayaran}) melebihi sisa PPh 21 yang belum disetor (Rp${sisaBelumDisetor}).`
    );
  }

  return lunasiPembayaranPPh21Atomic(id, {
    nominal_pembayaran: validated.nominal_pembayaran,
    tanggal_pembayaran: validated.tanggal_pembayaran,
    nomor_referensi: validated.nomor_referensi ?? null,
    catatan: validated.catatan ?? null,
    disetujui_oleh: approverUserId ?? null,
  });
}

// ── LAPORAN REKAP PPh 21 PER PERIODE ──────────────────────

export async function getLaporanPPh21(filters?: {
  tahun_periode?: number;
  bulan_periode?: number;
}) {
  const parsed = laporanPPh21QuerySchema.parse(filters ?? {});
  const [payrollRows, paymentRows] = await Promise.all([
    findPotonganPPh21ByPeriode(parsed),
    findPembayaranPPh21(parsed),
  ]);

  const periodeMap = new Map<
    string,
    {
      tahun_periode: number;
      bulan_periode: number;
      total_pph21_dipotong: number;
      total_pph21_disetor: number;
      jumlah_karyawan_terpotong: number;
      daftar_pembayaran: PembayaranPPh21Row[];
    }
  >();

  const getOrCreatePeriode = (tahun: number, bulan: number) => {
    const key = `${tahun}-${String(bulan).padStart(2, "0")}`;
    let entry = periodeMap.get(key);
    if (!entry) {
      entry = {
        tahun_periode: tahun,
        bulan_periode: bulan,
        total_pph21_dipotong: 0,
        total_pph21_disetor: 0,
        jumlah_karyawan_terpotong: 0,
        daftar_pembayaran: [],
      };
      periodeMap.set(key, entry);
    }
    return entry;
  };

  for (const row of payrollRows) {
    const entry = getOrCreatePeriode(row.tahun_periode, row.bulan_periode);
    const pphRow = (row.potongan ?? [])
      .filter((p) => isJenisPotonganPPh21(p.jenis))
      .reduce((sum, p) => sum + Number(p.jumlah ?? 0), 0);
    entry.total_pph21_dipotong += pphRow;
    if (pphRow > 0) {
      entry.jumlah_karyawan_terpotong += 1;
    }
  }

  for (const pay of paymentRows) {
    const entry = getOrCreatePeriode(pay.tahun_periode, pay.bulan_periode);
    entry.daftar_pembayaran.push(pay);
    if (pay.status === "SUDAH_DIBAYAR") {
      entry.total_pph21_disetor += Number(pay.nominal_pembayaran ?? 0);
    }
  }

  const rekap_periode = Array.from(periodeMap.values())
    .sort(
      (a, b) =>
        b.tahun_periode - a.tahun_periode || b.bulan_periode - a.bulan_periode
    )
    .map((item) => {
      const sisa_belum_disetor = Math.max(
        0,
        item.total_pph21_dipotong - item.total_pph21_disetor
      );
      const status_setoran =
        item.total_pph21_dipotong === 0 && item.total_pph21_disetor === 0
          ? ("NIHIL" as const)
          : sisa_belum_disetor === 0
          ? ("LUNAS" as const)
          : item.total_pph21_disetor > 0
          ? ("SEBAGIAN" as const)
          : ("BELUM_DISETOR" as const);

      return {
        tahun_periode: item.tahun_periode,
        bulan_periode: item.bulan_periode,
        total_pph21_dipotong: item.total_pph21_dipotong,
        total_pph21_disetor: item.total_pph21_disetor,
        sisa_belum_disetor,
        status_setoran,
        jumlah_karyawan_terpotong: item.jumlah_karyawan_terpotong,
        daftar_pembayaran: item.daftar_pembayaran,
      };
    });

  const ringkasan = rekap_periode.reduce(
    (acc, item) => {
      acc.total_pph21_dipotong += item.total_pph21_dipotong;
      acc.total_pph21_disetor += item.total_pph21_disetor;
      acc.sisa_belum_disetor += item.sisa_belum_disetor;
      return acc;
    },
    {
      total_pph21_dipotong: 0,
      total_pph21_disetor: 0,
      sisa_belum_disetor: 0,
    }
  );

  return {
    ringkasan,
    rekap_periode,
  };
}
