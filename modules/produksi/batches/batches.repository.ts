import { supabaseAdmin } from "@/lib/supabase/admin";
import type { CreateBatchInput } from "./batches.types";

const TABLE = "batch_produksi";

export async function findAll() {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select(
      `
      *,
      production_order(
        id_order,
        target_quantity,
        actual_quantity,
        rencana_produksi(
          bom(products(product_name))
        )
      ),
      pemeriksaan_qc(
        id_pemeriksaan,
        jenis_pemeriksaan,
        tanggal_pemeriksaan,
        hasil,
        status
      ),
      penyimpanan_gudang(
        id_penyimpanan,
        lokasi_rak,
        tanggal_simpan
      ),
      biaya_produksi(
        biaya_bahan_baku,
        biaya_tkl,
        biaya_bop
      ),
      perhitungan_hpp(
        total_biaya_produksi,
        hpp_per_unit,
        otorisasi_akuntansi(
          jenis_transaksi,
          status_persetujuan,
          tanggal_persetujuan
        )
      )
    `
    )
    .order("id_batch", { ascending: false });

  if (error) throw error;
  return data;
}

export async function findById(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select(
      `
      *,
      production_order(
        id_order,
        target_quantity,
        actual_quantity,
        rencana_produksi(
          bom(products(product_name))
        )
      ),
      pemeriksaan_qc(
        id_pemeriksaan,
        jenis_pemeriksaan,
        tanggal_pemeriksaan,
        hasil,
        status
      ),
      penyimpanan_gudang(
        id_penyimpanan,
        lokasi_rak,
        tanggal_simpan
      ),
      biaya_produksi(
        biaya_bahan_baku,
        biaya_tkl,
        biaya_bop
      ),
      perhitungan_hpp(
        total_biaya_produksi,
        hpp_per_unit,
        otorisasi_akuntansi(
          jenis_transaksi,
          status_persetujuan,
          tanggal_persetujuan
        )
      )
    `
    )
    .eq("id_batch", id)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function findByOrder(idOrder: string) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select("*")
    .eq("id_order", idOrder)
    .order("id_batch", { ascending: false });

  if (error) throw error;
  return data;
}

export async function create(input: CreateBatchInput) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .insert(input)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function update(id: number, input: Partial<CreateBatchInput>) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .update(input)
    .eq("id_batch", id)
    .select()
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function remove(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .delete()
    .eq("id_batch", id)
    .select("id_batch")
    .maybeSingle();

  if (error) throw error;
  return data;
}

// ── QC ───────────────────────────────────────────────────

export async function createQc(input: {
  id_batch: number;
  jenis_pemeriksaan: string;
  tanggal_pemeriksaan: string;
  hasil: string;
  status: string;
}) {
  const { data, error } = await supabaseAdmin
    .from("pemeriksaan_qc")
    .insert(input)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function updateQcStatus(idBatch: number, status: string) {
  const { data, error } = await supabaseAdmin
    .from("pemeriksaan_qc")
    .update({ status })
    .eq("id_batch", idBatch)
    .select()
    .maybeSingle();

  if (error) throw error;
  return data;
}

// ── STORAGE ──────────────────────────────────────────────

export async function upsertStorage(input: {
  id_batch: number;
  lokasi_rak: string;
  tanggal_simpan: string;
}) {
  const { data, error } = await supabaseAdmin
    .from("penyimpanan_gudang")
    .upsert(input, { onConflict: "id_batch" })
    .select()
    .single();

  if (error) throw error;
  return data;
}

// ── HPP ──────────────────────────────────────────────────

export async function upsertBiaya(input: {
  id_batch: number;
  biaya_bahan_baku: number;
  biaya_tkl: number;
  biaya_bop: number;
}) {
  const { data, error } = await supabaseAdmin
    .from("biaya_produksi")
    .upsert(input, { onConflict: "id_batch" })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function upsertHpp(input: {
  id_batch: number;
  total_biaya_produksi: number;
  hpp_per_unit: number;
}) {
  const { data, error } = await supabaseAdmin
    .from("perhitungan_hpp")
    .upsert(input, { onConflict: "id_batch" })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function createOtorisasi(input: {
  id_hpp: number;
  jenis_transaksi: string;
  status_persetujuan: string;
  tanggal_persetujuan: string;
}) {
  const { data, error } = await supabaseAdmin
    .from("otorisasi_akuntansi")
    .insert(input)
    .select()
    .single();

  if (error) throw error;
  return data;
}
