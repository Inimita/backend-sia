import * as repository from "./payroll.repository";
import {
  createPenggajianSchema,
  updatePenggajianSchema,
  tunjanganItemSchema,
  potonganItemSchema,
  payPenggajianSchema,
} from "./payroll.schema";
import type { PayrollStatus } from "./payroll.types";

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

export async function getPenggajianById(id: number) {
  const data = await repository.findById(id);
  if (!data) throw new Error("Data penggajian tidak ditemukan");
  return data;
}

export async function createPenggajian(input: unknown) {
  const validated = createPenggajianSchema.parse(input);

  const duplicate = await repository.findByKaryawanAndPeriode(
    validated.id_karyawan,
    validated.bulan_periode,
    validated.tahun_periode
  );
  if (duplicate) {
    throw new Error("Penggajian karyawan untuk periode tersebut sudah ada");
  }

  const total_tunjangan = validated.tunjangan.reduce(
    (sum, item) => sum + item.jumlah,
    0
  );
  const total_potongan = validated.potongan.reduce(
    (sum, item) => sum + item.jumlah,
    0
  );
  const { gaji_kotor, gaji_bersih } = hitungRekapGaji({
    gaji_pokok: validated.gaji_pokok,
    total_tunjangan,
    upah_lembur: validated.upah_lembur,
    total_potongan,
  });

  const created = await repository.create({
    id_karyawan: validated.id_karyawan,
    id_evaluasi: validated.id_evaluasi ?? null,
    user_id: validated.user_id ?? null,
    bulan_periode: validated.bulan_periode,
    tahun_periode: validated.tahun_periode,
    gaji_pokok: validated.gaji_pokok,
    total_tunjangan,
    upah_lembur: validated.upah_lembur,
    total_potongan,
    gaji_kotor,
    gaji_bersih,
    status: "Draft_HRD",
  });

  if (validated.tunjangan.length > 0) {
    await repository.insertTunjangan(
      validated.tunjangan.map((t) => ({
        id_penggajian: created.id_penggajian,
        jenis: t.jenis,
        jumlah: t.jumlah,
      }))
    );
  }

  if (validated.potongan.length > 0) {
    await repository.insertPotongan(
      validated.potongan.map((p) => ({
        id_penggajian: created.id_penggajian,
        jenis: p.jenis,
        keterangan: p.keterangan ?? null,
        jumlah: p.jumlah,
      }))
    );
  }

  return repository.findById(created.id_penggajian);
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

  return repository.findById(id);
}

export async function deletePenggajian(id: number) {
  const existing = await repository.findById(id);
  if (!existing) throw new Error("Data penggajian tidak ditemukan");
  if (existing.status !== "Draft_HRD") {
    throw new Error("Penggajian yang sudah disetujui/dibayar tidak bisa dihapus");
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

  await repository.insertTunjangan([
    {
      id_penggajian: idPenggajian,
      jenis: validated.jenis,
      jumlah: validated.jumlah,
    },
  ]);

  const total_tunjangan =
    Number(existing.total_tunjangan ?? 0) + validated.jumlah;
  const { gaji_kotor, gaji_bersih } = hitungRekapGaji({
    gaji_pokok: Number(existing.gaji_pokok),
    total_tunjangan,
    upah_lembur: Number(existing.upah_lembur ?? 0),
    total_potongan: Number(existing.total_potongan ?? 0),
  });

  await repository.update(idPenggajian, {
    total_tunjangan,
    gaji_kotor,
    gaji_bersih,
  });

  return repository.findById(idPenggajian);
}

export async function addPotongan(idPenggajian: number, input: unknown) {
  const validated = potonganItemSchema.parse(input);
  const existing = await repository.findById(idPenggajian);
  if (!existing) throw new Error("Data penggajian tidak ditemukan");
  if (existing.status !== "Draft_HRD") {
    throw new Error("Potongan hanya bisa ditambah saat status Draft_HRD");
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

  // 3. Catat Jurnal Penggajian (Debit Beban Gaji, Kredit Kas/Bank)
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

// ── UC-03: GENERATE DRAFT GAJI OTOMATIS (GATE UC-07 & UC-10) ──

export async function generateDraftPenggajian(input: {
  id_karyawan: number;
  bulan_periode: number;
  tahun_periode: number;
  user_id?: number | null;
  tarif_lembur_per_jam?: number;
  potongan_pph21?: number;
  potongan_bpjs?: number;
  tunjangan_tambahan?: Array<{ jenis: string; jumlah: number }>;
}) {
  const { id_karyawan, bulan_periode, tahun_periode } = input;

  // 1. Cek data induk karyawan (UC-01)
  const karyawan = await repository.findKaryawanById(id_karyawan);
  if (!karyawan) throw new Error("Data induk karyawan tidak ditemukan");

  // 2. Rentang tanggal periode (YYYY-MM-01 s.d. akhir bulan)
  const paddedMonth = String(bulan_periode).padStart(2, "0");
  const startDate = `${tahun_periode}-${paddedMonth}-01`;
  const lastDay = new Date(tahun_periode, bulan_periode, 0).getDate();
  const endDate = `${tahun_periode}-${paddedMonth}-${String(lastDay).padStart(2, "0")}`;
  const periodeLabel = `${tahun_periode}-${paddedMonth}`;

  // 3. Gate UC-07: Pastikan tidak ada absensi yang belum diverifikasi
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

  // 4. Gate UC-10: Pastikan evaluasi kinerja periode ini sudah ada
  const evaluasi = await repository.findEvaluasiByPeriode(
    id_karyawan,
    periodeLabel
  );
  if (!evaluasi) {
    throw new Error(
      `Evaluasi kinerja periode ${periodeLabel} belum tersedia (selesaikan UC-10 terlebih dahulu)`
    );
  }

  // 5. Hitung upah lembur otomatis dari lembur yang disetujui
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
  // Standar default tarif lembur per jam (1/173 gaji pokok) jika tidak dikirim manual
  const tarifLembur = input.tarif_lembur_per_jam ?? Math.round(gajiPokok / 173);
  const upahLembur = Math.round(totalJamLembur * tarifLembur);

  // 6. Susun tunjangan & potongan (PPh 21 + BPJS)
  const tunjangan: Array<{ jenis: string; jumlah: number }> = [
    ...(input.tunjangan_tambahan ?? []),
  ];
  if (Number(karyawan.tunjangan_jabatan ?? 0) > 0) {
    tunjangan.unshift({
      jenis: "Tunjangan Jabatan",
      jumlah: Number(karyawan.tunjangan_jabatan),
    });
  }

  const potongan: Array<{
    jenis: string;
    keterangan?: string | null;
    jumlah: number;
  }> = [];
  if ((input.potongan_pph21 ?? 0) > 0) {
    potongan.push({
      jenis: "PPh Pasal 21",
      keterangan: `PTKP: ${karyawan.status_ptkp ?? "-"}`,
      jumlah: input.potongan_pph21!,
    });
  }
  if ((input.potongan_bpjs ?? 0) > 0) {
    potongan.push({
      jenis: "BPJS",
      keterangan: `No BPJS: ${karyawan.no_bpjs ?? "-"}`,
      jumlah: input.potongan_bpjs!,
    });
  }

  // 7. Terbitkan draf rekapitulasi gaji (status Draft_HRD)
  return createPenggajian({
    id_karyawan,
    id_evaluasi: evaluasi.id_evaluasi,
    user_id: input.user_id ?? null,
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