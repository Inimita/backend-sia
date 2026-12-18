
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { CreateBatchInput } from "./batches.types";

const TABLE = "batch_produksi";

// ── QUERY ─────────────────────────────────────────────────

export async function findAll() {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select(`
      *,
      production_order(
        id_order,
        target_quantity,
        actual_quantity,
        rencana_produksi(
          satuan,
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
      tanggal_simpan,
      jumlah_tersimpan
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
    `)
    .order("id_batch", { ascending: false });

  if (error) throw error;
  return data;
}

export async function findById(id: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select(`
      *,
      production_order(
        id_order,
        target_quantity,
        actual_quantity,
        rencana_produksi(
          satuan,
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
      tanggal_simpan,
      jumlah_tersimpan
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
    `)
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

// ── CRUD ──────────────────────────────────────────────────

export async function create(input: CreateBatchInput) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .insert(input)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function update(
  id: number,
  input: Partial<CreateBatchInput>,
) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .update(input)
    .eq("id_batch", id)
    .select()
    .maybeSingle();

  if (error) throw error;
  return data;
}

// ── HASIL PRODUKSI ────────────────────────────────────────

export async function updateProductionResult(
  id: number,
  actualQuantity: number,
  rejectQuantity = 0,
) {
  const run = (withReject: boolean) =>
    supabaseAdmin
      .from(TABLE)
      .update({
        actual_quantity: actualQuantity,
        status_mutu: "Menunggu QC",
        ...(withReject ? { jumlah_reject: rejectQuantity } : {}),
      })
      .eq("id_batch", id)
      .select()
      .single();

  let { data, error } = await run(true);
  // Sebelum migrasi 030 diterapkan kolom jumlah_reject belum ada: simpan tanpa kolom itu.
  if (error && (error.code === "PGRST204" || error.code === "42703")) {
    ({ data, error } = await run(false));
  }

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

// ── QC ────────────────────────────────────────────────────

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


export async function updateQcReview(
  idBatch: number,
  qcNote: string,
) {
  const { data: existing, error: findError } = await supabaseAdmin
    .from("pemeriksaan_qc")
    .select("id_pemeriksaan")
    .eq("id_batch", idBatch)
    .eq("jenis_pemeriksaan", "Review Hasil Uji")
    .order("id_pemeriksaan", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (findError) throw findError;

  if (existing) {
    const { data, error } = await supabaseAdmin
      .from("pemeriksaan_qc")
      .update({
        hasil: qcNote,
        tanggal_pemeriksaan: new Date()
          .toISOString()
          .split("T")[0],
        status: "Ditinjau",
      })
      .eq("id_pemeriksaan", existing.id_pemeriksaan)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  return createQc({
    id_batch: idBatch,
    jenis_pemeriksaan: "Review Hasil Uji",
    tanggal_pemeriksaan: new Date()
      .toISOString()
      .split("T")[0],
    hasil: qcNote,
    status: "Ditinjau",
  });
}


export async function updateQcStatus(
  idBatch: number,
  status: string,
) {
  const { data, error } = await supabaseAdmin
    .from("pemeriksaan_qc")
    .update({ status })
    .eq("id_batch", idBatch)
    .select();

  if (error) throw error;
  return data;
}

// ── STORAGE ──────────────────────────────────────────────

export async function upsertStorage(input: {
  id_batch: number;
  lokasi_rak: string;
  tanggal_simpan: string;
  jumlah_tersimpan: number;
}) {
  const { data, error } = await supabaseAdmin
    .from("penyimpanan_gudang")
    .upsert(input, { onConflict: "id_batch" })
    .select()
    .single();

  if (error) throw error;
  return data;
}

// ── HPP ───────────────────────────────────────────────────

export async function upsertBiaya(input: {
  id_batch: number;
  biaya_bahan_baku: number;
  biaya_tkl: number;
  biaya_bop: number;
}) {
  // Tanpa constraint unik id_batch (sebelum migrasi 029) upsert onConflict ditolak
  // Postgres, jadi cari baris yang ada lalu update atau insert.
  const { data: existing, error: findError } = await supabaseAdmin
    .from("biaya_produksi")
    .select("id_biaya")
    .eq("id_batch", input.id_batch)
    .order("id_biaya", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (findError) throw findError;

  const { data, error } = existing
    ? await supabaseAdmin
        .from("biaya_produksi")
        .update(input)
        .eq("id_biaya", existing.id_biaya)
        .select()
        .single()
    : await supabaseAdmin
        .from("biaya_produksi")
        .insert(input)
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
  catatan_controller: string;
}) {
  const { data, error } = await supabaseAdmin
    .from("otorisasi_akuntansi")
    .insert(input)
    .select()
    .single();

  if (error) throw error;
  return data;
}



/**
 * Bahan per unit produk (BOM) untuk batch, beserta harga standar bahan.
 * Dipakai untuk menghitung HPP otomatis.
 */
export async function findBomCostLines(idBatch: number) {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select(`
      id_batch,
      actual_quantity,
      production_order(
        rencana_produksi(
          id_bom,
          bom(
            detail_bom(
              jumlah_kebutuhan,
              satuan,
              bahan(bahan_id, kode_bahan, nama_bahan, satuan, harga_standar)
            )
          )
        )
      )
    `)
    .eq("id_batch", idBatch)
    .maybeSingle();

  if (error) throw error;
  return data;
}

/** Harga beli terakhir per bahan dari PO (cadangan bila harga standar kosong). */
export async function findLatestPurchasePrices(bahanIds: number[]) {
  if (bahanIds.length === 0) return new Map<number, number>();
  const { data, error } = await supabaseAdmin
    .from("detail_po")
    .select("bahan_id, harga_satuan, detail_po_id")
    .in("bahan_id", bahanIds)
    .order("detail_po_id", { ascending: false });

  if (error) throw error;
  const prices = new Map<number, number>();
  for (const row of data ?? []) {
    const id = Number(row.bahan_id);
    if (!prices.has(id)) prices.set(id, Number(row.harga_satuan ?? 0));
  }
  return prices;
}
