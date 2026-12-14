
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isJenisPotonganPPh21, isValidISODate } from "./pph21.utils";
import { isJenisIuranJhtJpKaryawan } from "@/modules/penggajian/bpjs/bpjs.service";

export const JENIS_PENGEMBALIAN_PPH21 = "Pengembalian Lebih Potong PPh 21";

export async function findTarifTER(
  kategori: "A" | "B" | "C",
  penghasilanBruto: number,
  tanggalPerhitungan: string
) {
  if (!isValidISODate(tanggalPerhitungan)) {
    throw new Error(`Format tanggal perhitungan tidak valid: ${tanggalPerhitungan}`);
  }

  const { data, error } = await supabaseAdmin
    .from("detail_tarif_ter")
    .select(
      "id_detail_ter, kategori_ter, batas_bruto_min, batas_bruto_max, persentase_tarif"
    )
    .eq("kategori_ter", kategori)
    .lte("batas_bruto_min", penghasilanBruto)
    .or(
      `batas_bruto_max.gte.${penghasilanBruto},batas_bruto_max.is.null`
    )
    .lte("tanggal_mulai_berlaku", tanggalPerhitungan)
    .or(
      `tanggal_akhir_berlaku.gte.${tanggalPerhitungan},tanggal_akhir_berlaku.is.null`
    )
    .maybeSingle();

  if (error) {
    throw new Error(`Gagal mengambil tarif TER: ${error.message}`);
  }

  if (!data) {
    throw new Error(
      `Tarif TER kategori ${kategori} untuk bruto Rp${penghasilanBruto} tidak ditemukan.`
    );
  }

  return {
    id_detail_ter: data.id_detail_ter,
    kategori_ter: data.kategori_ter,
    persentase_ter: Number(data.persentase_tarif),
  };
}

export async function findHistoriPPh21Tahunan(
  idKaryawan: number,
  tahunPeriode: number,
  sebelumBulan: number
) {
  const { data, error } = await supabaseAdmin
    .from("penggajian")
    .select(`
      id_penggajian,
      bulan_periode,
      gaji_kotor,
      tunjangan(jenis, jumlah),
      potongan(jenis, keterangan, jumlah)
    `)
    .eq("id_karyawan", idKaryawan)
    .eq("tahun_periode", tahunPeriode)
    .lt("bulan_periode", sebelumBulan)
    .order("bulan_periode", { ascending: true });

  if (error) {
    throw new Error(`Gagal mengambil histori PPh 21 tahunan: ${error.message}`);
  }

  let totalBrutoSebelumnya = 0;
  let totalPPh21DipotongSebelumnya = 0;
  let totalIuranJhtJpSebelumnya = 0;
  const bulanTercatat: number[] = [];

  for (const row of data ?? []) {
    bulanTercatat.push(Number(row.bulan_periode));
    const refundTunjangan = (row.tunjangan ?? [])
      .filter((t: { jenis: string; jumlah: number }) => t.jenis === JENIS_PENGEMBALIAN_PPH21)
      .reduce((sum: number, t: { jumlah: number }) => sum + Number(t.jumlah ?? 0), 0);

    const potonganRows = (row.potongan ?? []) as Array<{
      jenis: string;
      keterangan?: string | null;
      jumlah: number;
    }>;

    const premiBpjsObjekBulanIni = potonganRows
      .filter((p) => isJenisPotonganPPh21(p.jenis) && typeof p.keterangan === "string")
      .reduce((sum, p) => {
        const match = /Premi BPJS Objek PPh21:\s*Rp(\d+)/i.exec(p.keterangan ?? "");
        return sum + (match ? Number(match[1]) : 0);
      }, 0);

    totalBrutoSebelumnya +=
      Math.max(0, Number(row.gaji_kotor ?? 0) - refundTunjangan) +
      premiBpjsObjekBulanIni;

    const pphBulanIni = potonganRows
      .filter((p) => isJenisPotonganPPh21(p.jenis))
      .reduce((sum, p) => sum + Number(p.jumlah ?? 0), 0);

    const iuranJhtJpBulanIni = potonganRows
      .filter((p) => isJenisIuranJhtJpKaryawan(p.jenis))
      .reduce((sum, p) => sum + Number(p.jumlah ?? 0), 0);

    totalPPh21DipotongSebelumnya += pphBulanIni;
    totalIuranJhtJpSebelumnya += iuranJhtJpBulanIni;
  }

  return {
    totalBrutoSebelumnya,
    totalPPh21DipotongSebelumnya,
    totalIuranJhtJpSebelumnya,
    jumlahPeriodeSebelumnya: bulanTercatat.length,
    bulanTercatat,
  };
}

export async function findPotonganPPh21ByPeriode(filters?: {
  tahun_periode?: number;
  bulan_periode?: number;
}) {
  let query = supabaseAdmin
    .from("penggajian")
    .select(`
      id_penggajian,
      id_karyawan,
      bulan_periode,
      tahun_periode,
      potongan(jenis, jumlah)
    `)
    .order("tahun_periode", { ascending: false })
    .order("bulan_periode", { ascending: false });

  if (filters?.tahun_periode !== undefined) {
    query = query.eq("tahun_periode", filters.tahun_periode);
  }
  if (filters?.bulan_periode !== undefined) {
    query = query.eq("bulan_periode", filters.bulan_periode);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(`Gagal mengambil data potongan PPh 21 payroll: ${error.message}`);
  }

  return (data ?? []) as Array<{
    id_penggajian: number;
    id_karyawan: number;
    bulan_periode: number;
    tahun_periode: number;
    potongan?: Array<{ jenis: string; jumlah: number }> | null;
  }>;
}

export interface PembayaranPPh21Row {
  id_pembayaran_pajak: number;
  bulan_periode: number;
  tahun_periode: number;
  total_pajak_terutang: number;
  nominal_pembayaran: number;
  tanggal_pembayaran: string | null;
  nomor_referensi: string | null;
  status: "BELUM_DIBAYAR" | "SUDAH_DIBAYAR";
  catatan: string | null;
  created_by: number | null;
  disetujui_oleh?: number | null;
  disetujui_pada?: string | null;
  created_at?: string;
  updated_at?: string;
}

export async function findPembayaranPPh21(filters?: {
  tahun_periode?: number;
  bulan_periode?: number;
  status?: string;
}): Promise<PembayaranPPh21Row[]> {
  let query = supabaseAdmin
    .from("pembayaran_pph21")
    .select("*")
    .order("tahun_periode", { ascending: false })
    .order("bulan_periode", { ascending: false })
    .order("id_pembayaran_pajak", { ascending: false });

  if (filters?.tahun_periode !== undefined) {
    query = query.eq("tahun_periode", filters.tahun_periode);
  }
  if (filters?.bulan_periode !== undefined) {
    query = query.eq("bulan_periode", filters.bulan_periode);
  }
  if (filters?.status) {
    query = query.eq("status", filters.status);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(`Gagal mengambil data pembayaran PPh 21: ${error.message}`);
  }
  return (data ?? []) as PembayaranPPh21Row[];
}

export async function findPembayaranPPh21ById(
  id: number
): Promise<PembayaranPPh21Row | null> {
  const { data, error } = await supabaseAdmin
    .from("pembayaran_pph21")
    .select("*")
    .eq("id_pembayaran_pajak", id)
    .maybeSingle();

  if (error) {
    throw new Error(`Gagal mengambil detail pembayaran PPh 21: ${error.message}`);
  }
  return data as PembayaranPPh21Row | null;
}

export async function createPembayaranPPh21Atomic(payload: {
  bulan_periode: number;
  tahun_periode: number;
  nominal_pembayaran: number;
  tanggal_pembayaran: string | null;
  nomor_referensi: string | null;
  status: "BELUM_DIBAYAR" | "SUDAH_DIBAYAR";
  catatan: string | null;
  created_by: number | null;
  disetujui_oleh?: number | null;
}): Promise<PembayaranPPh21Row> {
  const { data, error } = await supabaseAdmin.rpc(
    "create_pembayaran_pph21_atomic",
    {
      p_bulan_periode: payload.bulan_periode,
      p_tahun_periode: payload.tahun_periode,
      p_nominal_pembayaran: payload.nominal_pembayaran,
      p_tanggal_pembayaran: payload.tanggal_pembayaran,
      p_nomor_referensi: payload.nomor_referensi,
      p_status: payload.status,
      p_catatan: payload.catatan,
      p_created_by: payload.created_by,
      p_disetujui_oleh: payload.disetujui_oleh ?? null,
    }
  );

  if (error) {
    throw new Error(`Gagal menyimpan pembayaran PPh 21: ${error.message}`);
  }
  return data as PembayaranPPh21Row;
}

export async function lunasiPembayaranPPh21Atomic(
  id: number,
  payload: {
    nominal_pembayaran: number;
    tanggal_pembayaran: string;
    nomor_referensi: string | null;
    catatan: string | null;
    disetujui_oleh?: number | null;
  }
): Promise<PembayaranPPh21Row> {
  const { data, error } = await supabaseAdmin.rpc(
    "lunasi_pembayaran_pph21_atomic",
    {
      p_id_pembayaran_pajak: id,
      p_nominal_pembayaran: payload.nominal_pembayaran,
      p_tanggal_pembayaran: payload.tanggal_pembayaran,
      p_nomor_referensi: payload.nomor_referensi,
      p_catatan: payload.catatan,
      p_disetujui_oleh: payload.disetujui_oleh ?? null,
    }
  );

  if (error) {
    throw new Error(`Gagal melunasi pembayaran PPh 21: ${error.message}`);
  }
  return data as PembayaranPPh21Row;
}