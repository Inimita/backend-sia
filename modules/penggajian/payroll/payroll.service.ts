
import * as repository from "./payroll.repository";
import {
  summarizePayrollJournalRows,
  summarizePayrollRows,
} from "../reports/summary";
import {
  createPenggajianSchema,
  generateDraftPenggajianSchema,
  updatePenggajianSchema,
  tunjanganItemSchema,
  potonganItemSchema,
  payPenggajianSchema,
} from "./payroll.schema";
import type { PayrollStatus } from "./payroll.types";
import {
  hitungPPh21Bulanan,
  hitungPPh21MasaTerakhir,
  type KondisiKewajibanSubjektif,
} from "@/modules/perpajakan/pph21/pph21.service";
import {
  findHistoriPPh21Tahunan,
  JENIS_PENGEMBALIAN_PPH21,
} from "@/modules/perpajakan/pph21/pph21.repository";
import { isJenisPotonganPPh21 } from "@/modules/perpajakan/pph21/pph21.utils";
import {
  hitungKomponenBPJS,
  isJenisPotonganBPJSOtomatis,
  type KomponenBPJSResult,
} from "@/modules/penggajian/bpjs/bpjs.service";

const JENIS_PPH21 = "PPh Pasal 21";

function hitungJumlahBulanKerja(
  tanggalMasuk: string | null | undefined,
  tahunPeriode: number,
  bulanPeriode: number
): number {
  let bulanMulai = 1;
  if (tanggalMasuk && /^\d{4}-\d{2}-\d{2}/.test(tanggalMasuk)) {
    const [tahunMasukStr, bulanMasukStr] = tanggalMasuk.split("-");
    const tahunMasuk = Number(tahunMasukStr);
    const bulanMasuk = Number(bulanMasukStr);
    if (tahunMasuk === tahunPeriode && bulanMasuk >= 1 && bulanMasuk <= 12) {
      bulanMulai = bulanMasuk;
    } else if (tahunMasuk > tahunPeriode) {
      return 1;
    }
  }
  return Math.max(1, Math.min(12, bulanPeriode - bulanMulai + 1));
}

function isTanggalKeluarDiPeriode(
  tanggalKeluar: string | null | undefined,
  tahunPeriode: number,
  bulanPeriode: number
): boolean {
  if (!tanggalKeluar || !/^\d{4}-\d{2}-\d{2}/.test(tanggalKeluar)) {
    return false;
  }
  const [tahunStr, bulanStr] = tanggalKeluar.split("-");
  return Number(tahunStr) === tahunPeriode && Number(bulanStr) === bulanPeriode;
}

function validasiKondisiKewajibanSubjektif(params: {
  karyawan: {
    tanggal_masuk?: string | null;
    tanggal_keluar?: string | null;
    status_kewajiban_subjektif?: KondisiKewajibanSubjektif | null;
  };
  tahunPeriode: number;
  bulanPeriode: number;
  isBerhenti: boolean;
  requested: KondisiKewajibanSubjektif;
}): KondisiKewajibanSubjektif {
  const { karyawan, tahunPeriode, bulanPeriode, isBerhenti, requested } = params;

  if (
    karyawan.status_kewajiban_subjektif &&
    karyawan.status_kewajiban_subjektif !== requested
  ) {
    throw new Error(
      `Kondisi kewajiban subjektif (${requested}) tidak sesuai dengan data induk karyawan (${karyawan.status_kewajiban_subjektif}).`
    );
  }

  if (requested === "MULAI_SETELAH_JANUARI") {
    if (
      !karyawan.tanggal_masuk ||
      !/^\d{4}-\d{2}-\d{2}/.test(karyawan.tanggal_masuk)
    ) {
      throw new Error(
        "MULAI_SETELAH_JANUARI memerlukan tanggal_masuk karyawan yang valid pada data induk."
      );
    }
    const [tahunMasukStr, bulanMasukStr] = karyawan.tanggal_masuk.split("-");
    const tahunMasuk = Number(tahunMasukStr);
    const bulanMasuk = Number(bulanMasukStr);
    if (tahunMasuk !== tahunPeriode || bulanMasuk <= 1) {
      throw new Error(
        "MULAI_SETELAH_JANUARI hanya berlaku jika tanggal_masuk karyawan berada di tahun pajak berjalan setelah bulan Januari."
      );
    }
  }

  if (requested === "BERAKHIR_SEBELUM_DESEMBER") {
    const keluarDiPeriode =
      isBerhenti ||
      isTanggalKeluarDiPeriode(karyawan.tanggal_keluar, tahunPeriode, bulanPeriode);
    if (bulanPeriode >= 12 || !keluarDiPeriode) {
      throw new Error(
        "BERAKHIR_SEBELUM_DESEMBER hanya berlaku pada masa pajak karyawan berhenti bekerja sebelum bulan Desember."
      );
    }
  }

  return karyawan.status_kewajiban_subjektif ?? requested;
}

async function hitungKomponenPPh21UntukPeriode(params: {
  id_karyawan: number;
  karyawan: {
    status_ptkp: string | null;
    tanggal_masuk?: string | null;
    tanggal_keluar?: string | null;
    status_kewajiban_subjektif?: KondisiKewajibanSubjektif | null;
  };
  bulan_periode: number;
  tahun_periode: number;
  penghasilanBrutoBulanIni: number;
  iuranPensiunSetahun?: number;
  iuranJhtJpBulanIni?: number;
  premiBpjsObjekBulanIni?: number;
  is_karyawan_berhenti?: boolean;
  kondisiKewajibanSubjektif?: KondisiKewajibanSubjektif;
}) {
  const {
    id_karyawan,
    karyawan,
    bulan_periode,
    tahun_periode,
    penghasilanBrutoBulanIni,
    iuranPensiunSetahun = 0,
    iuranJhtJpBulanIni = 0,
    premiBpjsObjekBulanIni = 0,
    is_karyawan_berhenti = false,
    kondisiKewajibanSubjektif = "SUBJEK_PAJAK_PENUH",
  } = params;

  const paddedMonth = String(bulan_periode).padStart(2, "0");
  const startDate = `${tahun_periode}-${paddedMonth}-01`;

  const masaTerakhir =
    bulan_periode === 12 ||
    is_karyawan_berhenti ||
    isTanggalKeluarDiPeriode(karyawan.tanggal_keluar, tahun_periode, bulan_periode);

  if (!masaTerakhir) {
    const hasilTER = await hitungPPh21Bulanan({
      statusPTKP: karyawan.status_ptkp,
      penghasilanBruto: penghasilanBrutoBulanIni,
      tanggalPerhitungan: startDate,
    });

    return {
      potonganPPh21:
        hasilTER.jumlah_pajak > 0
          ? {
              jenis: JENIS_PPH21,
              keterangan: [
                `Metode: TER Bulanan`,
                `PTKP: ${karyawan.status_ptkp}`,
                `Kategori TER: ${hasilTER.kategori_ter}`,
                `Tarif TER: ${hasilTER.persentase_ter}%`,
                `Bruto: Rp${penghasilanBrutoBulanIni}`,
                ...(premiBpjsObjekBulanIni > 0
                  ? [`Premi BPJS Objek PPh21: Rp${premiBpjsObjekBulanIni}`]
                  : []),
                `ID Tarif TER: ${hasilTER.id_detail_ter}`,
              ].join(" | "),
              jumlah: hasilTER.jumlah_pajak,
            }
          : null,
      tunjanganRefund: null,
    };
  }

  const histori = await findHistoriPPh21Tahunan(
    id_karyawan,
    tahun_periode,
    bulan_periode
  );

  const jumlahBulanKerja = hitungJumlahBulanKerja(
    karyawan.tanggal_masuk,
    tahun_periode,
    bulan_periode
  );

  const penghasilanBrutoSetahun =
    histori.totalBrutoSebelumnya + penghasilanBrutoBulanIni;

  const kondisiTervalidasi = validasiKondisiKewajibanSubjektif({
    karyawan,
    tahunPeriode: tahun_periode,
    bulanPeriode: bulan_periode,
    isBerhenti: is_karyawan_berhenti,
    requested: kondisiKewajibanSubjektif,
  });

  const totalIuranPensiunDanJhtJp =
    iuranPensiunSetahun + histori.totalIuranJhtJpSebelumnya + iuranJhtJpBulanIni;

  const hasilRekonsiliasi = hitungPPh21MasaTerakhir({
    statusPTKP: karyawan.status_ptkp,
    penghasilanBrutoSetahun,
    iuranPensiunSetahun: totalIuranPensiunDanJhtJp,
    jumlahBulanKerja,
    kondisiKewajibanSubjektif: kondisiTervalidasi,
    pph21DipotongSebelumnya: histori.totalPPh21DipotongSebelumnya,
  });

  const detailKeterangan = [
    `Metode: Rekonsiliasi Pasal 17 (${bulan_periode === 12 ? "Desember" : "Berhenti Kerja"} - ${hasilRekonsiliasi.metode_bagian_tahun} [${hasilRekonsiliasi.kondisi_kewajiban_subjektif}])`,
    `PTKP: ${karyawan.status_ptkp}`,
    `Bulan Kerja: ${jumlahBulanKerja}`,
    `Bruto Setahun: Rp${hasilRekonsiliasi.penghasilan_bruto_setahun}`,
    ...(premiBpjsObjekBulanIni > 0
      ? [`Premi BPJS Objek PPh21: Rp${premiBpjsObjekBulanIni}`]
      : []),
    `Iuran Pensiun/JHT/JP: Rp${hasilRekonsiliasi.iuran_pensiun_setahun}`,
    `Biaya Jabatan: Rp${hasilRekonsiliasi.biaya_jabatan}`,
    `PKP: Rp${hasilRekonsiliasi.pkp_setahun}`,
    `PPh Terutang: Rp${hasilRekonsiliasi.pph21_terutang_setahun}`,
    `Kredit Jan-Prev: Rp${hasilRekonsiliasi.kredit_pajak_sebelumnya}`,
    `Status: ${hasilRekonsiliasi.status_rekonsiliasi}`,
  ].join(" | ");

  if (hasilRekonsiliasi.jumlah_pajak > 0) {
    return {
      potonganPPh21: {
        jenis: JENIS_PPH21,
        keterangan: detailKeterangan,
        jumlah: hasilRekonsiliasi.jumlah_pajak,
      },
      tunjanganRefund: null,
    };
  }

  if (hasilRekonsiliasi.jumlah_pajak < 0) {
    return {
      potonganPPh21: null,
      tunjanganRefund: {
        jenis: JENIS_PENGEMBALIAN_PPH21,
        jumlah: Math.abs(hasilRekonsiliasi.jumlah_pajak),
      },
    };
  }

  return {
    potonganPPh21: null,
    tunjanganRefund: null,
  };
}

async function savePenggajianAtomic(params: {
  id_karyawan: number;
  id_evaluasi?: number | null;
  user_id?: number | null;
  bulan_periode: number;
  tahun_periode: number;
  gaji_pokok: number;
  upah_lembur: number;
  tunjangan: Array<{ jenis: string; jumlah: number }>;
  potongan: Array<{ jenis: string; keterangan?: string | null; jumlah: number }>;
}) {
  const total_tunjangan = params.tunjangan.reduce(
    (sum, item) => sum + item.jumlah,
    0
  );
  const total_potongan = params.potongan.reduce(
    (sum, item) => sum + item.jumlah,
    0
  );

  const { gaji_kotor, gaji_bersih } = hitungRekapGaji({
    gaji_pokok: params.gaji_pokok,
    total_tunjangan,
    upah_lembur: params.upah_lembur,
    total_potongan,
  });

  const created = await repository.createAtomic(
    {
      id_karyawan: params.id_karyawan,
      id_evaluasi: params.id_evaluasi ?? null,
      user_id: params.user_id ?? null,
      bulan_periode: params.bulan_periode,
      tahun_periode: params.tahun_periode,
      gaji_pokok: params.gaji_pokok,
      total_tunjangan,
      upah_lembur: params.upah_lembur,
      total_potongan,
      gaji_kotor,
      gaji_bersih,
      status: "Draft_HRD",
    },
    params.tunjangan,
    params.potongan
  );

  return repository.findById(created.id_penggajian);
}

async function recalculatePPh21ForDraft(
  idPenggajian: number,
  isKaryawanBerhenti = false
) {
  const current = await repository.findById(idPenggajian);
  if (!current) throw new Error("Data penggajian tidak ditemukan");

  const karyawan =
    current.karyawan ?? (await repository.findKaryawanById(current.id_karyawan));
  if (!karyawan) throw new Error("Data induk karyawan tidak ditemukan");

  const existingTunjangan = (current.tunjangan ?? []) as Array<{
    id_tunjangan: number;
    jenis: string;
    jumlah: number;
  }>;
  const existingPotongan = (current.potongan ?? []) as Array<{
    id_potongan: number;
    jenis: string;
    jumlah: number;
  }>;

  const refundIds = existingTunjangan
    .filter((t) => t.jenis === JENIS_PENGEMBALIAN_PPH21)
    .map((t) => t.id_tunjangan);

  const autoPotonganIds = existingPotongan
    .filter(
      (p) => isJenisPotonganPPh21(p.jenis) || isJenisPotonganBPJSOtomatis(p.jenis)
    )
    .map((p) => p.id_potongan);

  if (refundIds.length > 0) {
    await repository.deleteTunjanganByIds(refundIds);
  }
  if (autoPotonganIds.length > 0) {
    await repository.deletePotonganByIds(autoPotonganIds);
  }

  const totalTunjanganNonRefund = existingTunjangan
    .filter((t) => t.jenis !== JENIS_PENGEMBALIAN_PPH21)
    .reduce((sum, t) => sum + Number(t.jumlah ?? 0), 0);

  const totalPotonganNonAuto = existingPotongan
    .filter(
      (p) =>
        !isJenisPotonganPPh21(p.jenis) && !isJenisPotonganBPJSOtomatis(p.jenis)
    )
    .reduce((sum, p) => sum + Number(p.jumlah ?? 0), 0);

  const gajiPokok = Number(current.gaji_pokok ?? 0);
  const upahLembur = Number(current.upah_lembur ?? 0);
  const tunjanganJabatan =
    existingTunjangan.find((t) => t.jenis === "Tunjangan Jabatan")?.jumlah ??
    Number(karyawan.tunjangan_jabatan ?? 0);

  const shouldHitungBpjs =
    Boolean(karyawan.no_bpjs) ||
    existingPotongan.some((p) => isJenisPotonganBPJSOtomatis(p.jenis));

  const bpjsResult: KomponenBPJSResult | null = shouldHitungBpjs
    ? hitungKomponenBPJS({
        upahDasar: gajiPokok + Number(tunjanganJabatan),
        tahunPeriode: current.tahun_periode,
        bulanPeriode: current.bulan_periode,
        noBpjs: karyawan.no_bpjs,
      })
    : null;

  const premiBpjsObjek = bpjsResult?.perusahaan.total_premi_objek_pph21 ?? 0;
  const iuranJhtJpBulanIni =
    bpjsResult?.karyawan.total_pengurang_pph21_masa_terakhir ?? 0;

  const penghasilanBrutoObjek =
    gajiPokok + totalTunjanganNonRefund + upahLembur + premiBpjsObjek;

  const { potonganPPh21, tunjanganRefund } =
    await hitungKomponenPPh21UntukPeriode({
      id_karyawan: current.id_karyawan,
      karyawan,
      bulan_periode: current.bulan_periode,
      tahun_periode: current.tahun_periode,
      penghasilanBrutoBulanIni: penghasilanBrutoObjek,
      iuranJhtJpBulanIni,
      premiBpjsObjekBulanIni: premiBpjsObjek,
      is_karyawan_berhenti: isKaryawanBerhenti,
    });

  const potonganToInsert: Array<{
    id_penggajian: number;
    jenis: string;
    keterangan?: string | null;
    jumlah: number;
  }> = [];

  if (potonganPPh21) {
    potonganToInsert.push({
      id_penggajian: idPenggajian,
      jenis: potonganPPh21.jenis,
      keterangan: potonganPPh21.keterangan,
      jumlah: potonganPPh21.jumlah,
    });
  }

  if (bpjsResult) {
    for (const bpjsItem of bpjsResult.potongan_items) {
      potonganToInsert.push({
        id_penggajian: idPenggajian,
        jenis: bpjsItem.jenis,
        keterangan: bpjsItem.keterangan,
        jumlah: bpjsItem.jumlah,
      });
    }
  }

  if (potonganToInsert.length > 0) {
    await repository.insertPotongan(potonganToInsert);
  }

  if (tunjanganRefund) {
    await repository.insertTunjangan([
      {
        id_penggajian: idPenggajian,
        jenis: tunjanganRefund.jenis,
        jumlah: tunjanganRefund.jumlah,
      },
    ]);
  }

  const total_tunjangan =
    totalTunjanganNonRefund + (tunjanganRefund?.jumlah ?? 0);
  const total_potongan =
    totalPotonganNonAuto +
    (bpjsResult?.karyawan.total_potongan_karyawan ?? 0) +
    (potonganPPh21?.jumlah ?? 0);

  const { gaji_kotor, gaji_bersih } = hitungRekapGaji({
    gaji_pokok: gajiPokok,
    total_tunjangan,
    upah_lembur: upahLembur,
    total_potongan,
  });

  await repository.update(idPenggajian, {
    total_tunjangan,
    total_potongan,
    gaji_kotor,
    gaji_bersih,
  });

  return repository.findById(idPenggajian);
}

function hitungRekapGaji(params: {
  gaji_pokok: number;
  total_tunjangan: number;
  upah_lembur: number;
  total_potongan: number;
}) {
  const gaji_kotor =
    params.gaji_pokok + params.total_tunjangan + params.upah_lembur;
  const gaji_bersih = Math.max(0, gaji_kotor - params.total_potongan);

  return { gaji_kotor, gaji_bersih };
}

export async function getAllPenggajian(filters?: {
  id_karyawan?: number;
  bulan_periode?: number;
  tahun_periode?: number;
  status?: PayrollStatus;
}) {
  return repository.findAll(filters);
}

export async function getPayrollSummary() {
  const rows = await repository.findPayrollSummaryRows();
  return summarizePayrollRows(rows);
}

export async function getPayrollJournalSummary() {
  const rows = await repository.findPayrollJournalSummaryRows();
  return summarizePayrollJournalRows(rows);
}

export async function getPenggajianById(id: number) {
  const data = await repository.findById(id);
  if (!data) throw new Error("Data penggajian tidak ditemukan");
  return data;
}

export async function createPenggajian(input: unknown) {
  const validated = createPenggajianSchema.parse(input);

  for (const p of validated.potongan) {
    if (isJenisPotonganPPh21(p.jenis)) {
      throw new Error(
        "Potongan PPh 21 dihitung otomatis oleh sistem dan tidak dapat dimasukkan secara manual."
      );
    }
  }

  for (const t of validated.tunjangan) {
    if (t.jenis.trim().toLowerCase() === JENIS_PENGEMBALIAN_PPH21.toLowerCase()) {
      throw new Error(
        "Komponen pengembalian lebih potong PPh 21 dihitung otomatis oleh sistem."
      );
    }
  }

  const duplicate = await repository.findByKaryawanAndPeriode(
    validated.id_karyawan,
    validated.bulan_periode,
    validated.tahun_periode
  );

  if (duplicate) {
    throw new Error("Penggajian karyawan untuk periode tersebut sudah ada");
  }

  const karyawan = await repository.findKaryawanById(validated.id_karyawan);
  if (!karyawan) {
    throw new Error("Data induk karyawan tidak ditemukan");
  }

  const totalTunjanganInput = validated.tunjangan.reduce(
    (sum, item) => sum + item.jumlah,
    0
  );
  const penghasilanBrutoObjek =
    validated.gaji_pokok + totalTunjanganInput + validated.upah_lembur;

  const { potonganPPh21, tunjanganRefund } =
    await hitungKomponenPPh21UntukPeriode({
      id_karyawan: validated.id_karyawan,
      karyawan,
      bulan_periode: validated.bulan_periode,
      tahun_periode: validated.tahun_periode,
      penghasilanBrutoBulanIni: penghasilanBrutoObjek,
      iuranPensiunSetahun: validated.iuran_pensiun_setahun,
      is_karyawan_berhenti: validated.is_karyawan_berhenti,
      kondisiKewajibanSubjektif: validated.kondisi_kewajiban_subjektif,
    });

  const tunjanganFinal = tunjanganRefund
    ? [...validated.tunjangan, tunjanganRefund]
    : [...validated.tunjangan];

  const potonganFinal = potonganPPh21
    ? [...validated.potongan, potonganPPh21]
    : [...validated.potongan];

  return savePenggajianAtomic({
    id_karyawan: validated.id_karyawan,
    id_evaluasi: validated.id_evaluasi ?? null,
    user_id: validated.user_id ?? null,
    bulan_periode: validated.bulan_periode,
    tahun_periode: validated.tahun_periode,
    gaji_pokok: validated.gaji_pokok,
    upah_lembur: validated.upah_lembur,
    tunjangan: tunjanganFinal,
    potongan: potonganFinal,
  });
}

export async function updatePenggajian(id: number, input: unknown) {
  const validated = updatePenggajianSchema.parse(input);
  const existing = await repository.findById(id);

  if (!existing) throw new Error("Data penggajian tidak ditemukan");

  if (existing.status !== "Draft_HRD") {
    throw new Error("Hanya penggajian berstatus Draft_HRD yang bisa diubah");
  }

  const gaji_pokok = validated.gaji_pokok ?? Number(existing.gaji_pokok);
  const upah_lembur = validated.upah_lembur ?? Number(existing.upah_lembur);
  const total_tunjangan = Number(existing.total_tunjangan ?? 0);
  const total_potongan = Number(existing.total_potongan ?? 0);

  const { gaji_kotor, gaji_bersih } = hitungRekapGaji({
    gaji_pokok,
    total_tunjangan,
    upah_lembur,
    total_potongan,
  });

  await repository.update(id, {
    id_evaluasi:
      validated.id_evaluasi !== undefined
        ? validated.id_evaluasi
        : existing.id_evaluasi,
    gaji_pokok,
    upah_lembur,
    gaji_kotor,
    gaji_bersih,
  });

  // Hitung ulang PPh 21 agar tetap konsisten setelah perubahan gaji pokok atau lembur.
  return recalculatePPh21ForDraft(id, validated.is_karyawan_berhenti);
}

export async function deletePenggajian(id: number) {
  const existing = await repository.findById(id);

  if (!existing) throw new Error("Data penggajian tidak ditemukan");

  if (existing.status !== "Draft_HRD") {
    throw new Error(
      "Penggajian yang sudah disetujui/dibayar tidak bisa dihapus"
    );
  }

  return repository.remove(id);
}

// ── ITEM KOMPONEN GAJI ────────────────────────────────────

export async function addTunjangan(idPenggajian: number, input: unknown) {
  const validated = tunjanganItemSchema.parse(input);
  const existing = await repository.findById(idPenggajian);

  if (!existing) throw new Error("Data penggajian tidak ditemukan");

  if (existing.status !== "Draft_HRD") {
    throw new Error("Tunjangan hanya bisa ditambah saat status Draft_HRD");
  }

  if (
    validated.jenis.trim().toLowerCase() ===
    JENIS_PENGEMBALIAN_PPH21.toLowerCase()
  ) {
    throw new Error(
      "Komponen pengembalian lebih potong PPh 21 dihitung otomatis oleh sistem."
    );
  }

  await repository.insertTunjangan([
    {
      id_penggajian: idPenggajian,
      jenis: validated.jenis,
      jumlah: validated.jumlah,
    },
  ]);

  // Hitung ulang PPh 21 agar perubahan komponen tunjangan langsung tercermin pada pajak.
  return recalculatePPh21ForDraft(idPenggajian);
}

export async function addPotongan(idPenggajian: number, input: unknown) {
  const validated = potonganItemSchema.parse(input);
  const existing = await repository.findById(idPenggajian);

  if (!existing) throw new Error("Data penggajian tidak ditemukan");

  if (existing.status !== "Draft_HRD") {
    throw new Error("Potongan hanya bisa ditambah saat status Draft_HRD");
  }

  if (isJenisPotonganPPh21(validated.jenis)) {
    throw new Error(
      "Potongan PPh 21 dihitung otomatis oleh sistem dan tidak dapat ditambahkan manual."
    );
  }

  await repository.insertPotongan([
    {
      id_penggajian: idPenggajian,
      jenis: validated.jenis,
      keterangan: validated.keterangan ?? null,
      jumlah: validated.jumlah,
    },
  ]);

  const total_potongan =
    Number(existing.total_potongan ?? 0) + validated.jumlah;

  const { gaji_kotor, gaji_bersih } = hitungRekapGaji({
    gaji_pokok: Number(existing.gaji_pokok),
    total_tunjangan: Number(existing.total_tunjangan ?? 0),
    upah_lembur: Number(existing.upah_lembur ?? 0),
    total_potongan,
  });

  await repository.update(idPenggajian, {
    total_potongan,
    gaji_kotor,
    gaji_bersih,
  });

  return repository.findById(idPenggajian);
}

// ── WORKFLOW ACTIONS ──────────────────────────────────────

export async function approveFinance(id: number) {
  const existing = await repository.findById(id);

  if (!existing) throw new Error("Data penggajian tidak ditemukan");

  if (existing.status !== "Draft_HRD") {
    throw new Error("Penggajian tidak dalam status Draft_HRD");
  }

  await repository.update(id, { status: "Approved_Finance" });

  return repository.findById(id);
}

export async function returnToDraft(id: number) {
  const existing = await repository.findById(id);

  if (!existing) throw new Error("Data penggajian tidak ditemukan");

  if (existing.status !== "Approved_Finance") {
    throw new Error(
      "Hanya penggajian berstatus Approved_Finance yang bisa dikembalikan ke Draft_HRD"
    );
  }

  await repository.update(id, { status: "Draft_HRD" });

  return repository.findById(id);
}

export async function payPayroll(id: number, input: unknown) {
  const validated = payPenggajianSchema.parse(input);
  const existing = await repository.findById(id);

  if (!existing) throw new Error("Data penggajian tidak ditemukan");

  if (existing.status !== "Approved_Finance") {
    throw new Error("Penggajian harus disetujui Finance terlebih dahulu");
  }

  const tglBayar =
    validated.tgl_bayar ?? new Date().toISOString().split("T")[0];

  const gajiBersih = Number(existing.gaji_bersih ?? 0);

  // 1. Update status menjadi Paid_Bank
  await repository.update(id, {
    status: "Paid_Bank",
    tgl_bayar: tglBayar,
  });

  // 2. Terbitkan Slip Gaji
  const noSlip = `SLIP-${existing.tahun_periode}${String(
    existing.bulan_periode
  ).padStart(2, "0")}-${String(id).padStart(4, "0")}`;

  await repository.upsertSlipGaji({
    id_penggajian: id,
    no_slip: noSlip,
    tgl_terbit: tglBayar,
  });

  // 3. Catat Jurnal Penggajian
  const jurnalEntries = await repository.createJurnalEntries([
    {
      id_penggajian: id,
      akun_id: validated.akun_beban_gaji_id,
      tgl_jurnal: tglBayar,
      debit: gajiBersih,
      kredit: 0,
      status_posting: "Posted",
    },
    {
      id_penggajian: id,
      akun_id: validated.akun_kas_bank_id,
      tgl_jurnal: tglBayar,
      debit: 0,
      kredit: gajiBersih,
      status_posting: "Posted",
    },
  ]);

  // 4. Catat ke Laporan Penggajian
  await repository.createLaporanPenggajian({
    id_jurnal: jurnalEntries[0]?.id_jurnal ?? null,
    id_penggajian: id,
    id_karyawan: existing.id_karyawan,
    jenis_laporan: "Pembayaran Gaji",
    laporan_deskripsi: `Pembayaran gaji periode ${existing.bulan_periode}/${existing.tahun_periode} (${noSlip})`,
    bulan_periode: existing.bulan_periode,
    tahun_periode: existing.tahun_periode,
  });

  return repository.findById(id);
}

// ── UC-03: GENERATE DRAFT GAJI OTOMATIS ───────────────────

export async function generateDraftPenggajian(input: unknown) {
  const validated = generateDraftPenggajianSchema.parse(input);
  const { id_karyawan, bulan_periode, tahun_periode } = validated;

  // 0. Cegah duplikasi payroll sebelum memproses kalkulasi
  const duplicate = await repository.findByKaryawanAndPeriode(
    id_karyawan,
    bulan_periode,
    tahun_periode
  );

  if (duplicate) {
    throw new Error("Penggajian karyawan untuk periode tersebut sudah ada");
  }

  // 1. Ambil data induk karyawan
  const karyawan = await repository.findKaryawanById(id_karyawan);

  if (!karyawan) {
    throw new Error("Data induk karyawan tidak ditemukan");
  }

  // 2. Rentang tanggal periode
  const paddedMonth = String(bulan_periode).padStart(2, "0");
  const startDate = `${tahun_periode}-${paddedMonth}-01`;

  const lastDay = new Date(
    tahun_periode,
    bulan_periode,
    0
  ).getDate();

  const endDate = `${tahun_periode}-${paddedMonth}-${String(
    lastDay
  ).padStart(2, "0")}`;

  const periodeLabel = `${tahun_periode}-${paddedMonth}`;

  // 3. Gate UC-07: Pastikan absensi sudah diverifikasi
  const unverifiedCount = await repository.countUnverifiedAbsensi(
    id_karyawan,
    startDate,
    endDate
  );

  if (unverifiedCount > 0) {
    throw new Error(
      `Masih ada ${unverifiedCount} data absensi yang belum diverifikasi (selesaikan UC-07 terlebih dahulu)`
    );
  }

  // 4. Gate UC-10: Pastikan evaluasi kinerja sudah tersedia
  const evaluasi = await repository.findEvaluasiByPeriode(
    id_karyawan,
    periodeLabel
  );

  if (!evaluasi) {
    throw new Error(
      `Evaluasi kinerja periode ${periodeLabel} belum tersedia (selesaikan UC-10 terlebih dahulu)`
    );
  }

  // 5. Hitung upah lembur
  const lemburList = await repository.findApprovedLemburByPeriode(
    id_karyawan,
    startDate,
    endDate
  );

  const totalJamLembur = lemburList.reduce(
    (sum, item) => sum + Number(item.durasi_jam ?? 0),
    0
  );

  const gajiPokok = Number(karyawan.gaji_pokok ?? 0);

  const tarifLembur =
    validated.tarif_lembur_per_jam ?? Math.round(gajiPokok / 173);

  const upahLembur = Math.round(totalJamLembur * tarifLembur);

  // 6. Susun tunjangan & hitung bruto objek PPh 21
  const tunjanganTambahan = validated.tunjangan_tambahan;
  for (const item of tunjanganTambahan) {
    if (
      item.jenis.trim().toLowerCase() ===
      JENIS_PENGEMBALIAN_PPH21.toLowerCase()
    ) {
      throw new Error(
        "Komponen pengembalian lebih potong PPh 21 dihitung otomatis oleh sistem."
      );
    }
  }
  const tunjangan: Array<{ jenis: string; jumlah: number }> = tunjanganTambahan.map(
    (item) => ({
      jenis: item.jenis,
      jumlah: item.jumlah,
    })
  );

  let totalTunjanganObjekPPh21 = tunjanganTambahan
    .filter((item) => item.objek_pph21 !== false)
    .reduce((sum, item) => sum + item.jumlah, 0);

  if (Number(karyawan.tunjangan_jabatan ?? 0) > 0) {
    const tjJabatan = Number(karyawan.tunjangan_jabatan);
    tunjangan.unshift({
      jenis: "Tunjangan Jabatan",
      jumlah: tjJabatan,
    });
    totalTunjanganObjekPPh21 += tjJabatan;
  }

  const upahTetapBpjs = gajiPokok + Number(karyawan.tunjangan_jabatan ?? 0);
  const shouldHitungBpjs =
    validated.hitung_bpjs_otomatis ?? Boolean(karyawan.no_bpjs);

  const bpjsResult: KomponenBPJSResult | null = shouldHitungBpjs
    ? hitungKomponenBPJS({
        upahDasar: upahTetapBpjs,
        tahunPeriode: tahun_periode,
        bulanPeriode: bulan_periode,
        noBpjs: karyawan.no_bpjs,
        ikutBpjsKesehatan: validated.ikut_bpjs_kesehatan,
        ikutBpjsKetenagakerjaan: validated.ikut_bpjs_ketenagakerjaan,
        kelompokRisikoJKK: validated.kelompok_risiko_jkk,
      })
    : null;

  const premiBpjsObjek = bpjsResult?.perusahaan.total_premi_objek_pph21 ?? 0;
  const iuranJhtJpBulanIni =
    bpjsResult?.karyawan.total_pengurang_pph21_masa_terakhir ?? 0;

  // 7. Hitung bruto PPh 21 (termasuk premi JKK/JKM/BPJS Kesehatan porsi perusahaan yang menjadi objek PPh 21)
  const penghasilanBruto =
    gajiPokok +
    totalTunjanganObjekPPh21 +
    upahLembur +
    premiBpjsObjek;

  if (!Number.isFinite(penghasilanBruto) || penghasilanBruto < 0) {
    throw new Error("Penghasilan bruto untuk PPh 21 tidak valid.");
  }

  // 8. Hitung PPh 21 otomatis (TER bulanan atau Rekonsiliasi Pasal 17 masa terakhir)
  const { potonganPPh21, tunjanganRefund } =
    await hitungKomponenPPh21UntukPeriode({
      id_karyawan,
      karyawan,
      bulan_periode,
      tahun_periode,
      penghasilanBrutoBulanIni: penghasilanBruto,
      iuranPensiunSetahun: validated.iuran_pensiun_setahun,
      iuranJhtJpBulanIni,
      premiBpjsObjekBulanIni: premiBpjsObjek,
      is_karyawan_berhenti: validated.is_karyawan_berhenti,
      kondisiKewajibanSubjektif: validated.kondisi_kewajiban_subjektif,
    });

  if (tunjanganRefund) {
    tunjangan.push(tunjanganRefund);
  }

  // 9. Susun potongan
  const potongan: Array<{
    jenis: string;
    keterangan?: string | null;
    jumlah: number;
  }> = [];

  if (potonganPPh21) {
    potongan.push(potonganPPh21);
  }

  if (bpjsResult) {
    for (const bpjsItem of bpjsResult.potongan_items) {
      potongan.push(bpjsItem);
    }
  }

  // 10. Terbitkan draft penggajian secara atomik
  return savePenggajianAtomic({
    id_karyawan,
    id_evaluasi: evaluasi.id_evaluasi,
    user_id: validated.user_id ?? null,
    bulan_periode,
    tahun_periode,
    gaji_pokok: gajiPokok,
    upah_lembur: upahLembur,
    tunjangan,
    potongan,
  });
}

// ── UC-08: ESS - UNDUH / LIHAT SLIP GAJI KARYAWAN ────────

export async function getSlipGajiKaryawan(
  idKaryawan: number,
  bulan?: number,
  tahun?: number
) {
  return repository.findSlipGajiByKaryawan(idKaryawan, bulan, tahun);
}
