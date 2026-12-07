import { randomUUID } from "node:crypto";

import { supabaseAdmin } from "@/lib/supabase/admin";

import type {
  CreatePermintaanBahanInput,
  CreateDetailPermintaanBahanRecord,
  PermintaanBahanQuery,
  PermintaanBahanRecord,
  PermintaanBahanWithDetails,
  BahanPermintaanRecord,
  DetailPermintaanBahanRecord,
  VerificationDetailUpdate,
} from "./permintaan-bahan.types";

const HEADER_TABLE = "permintaan_bahan";
const DETAIL_TABLE = "detail_permintaan_bahan";
const MATERIAL_TABLE = "bahan";

const HEADER_COLUMNS =
  "permintaan_id,no_permintaan,tanggal_permintaan,tanggal_dibutuhkan,no_perintah_produksi,pemohon_id,departemen,alasan,prioritas,catatan_perubahan,status,diverifikasi_oleh,tanggal_verifikasi";

const DETAIL_COLUMNS =
  "detail_permintaan_id,permintaan_id,bahan_id,jumlah,satuan,stok_tersedia,jumlah_dibeli";

const MATERIAL_COLUMNS =
  "bahan_id,kode_bahan,nama_bahan,jenis_bahan,satuan,stok_minimum,stok_saat_ini,status";

/**
 * Menghasilkan tanggal lokal Asia/Jakarta dalam format YYYY-MM-DD.
 */
function getJakartaDate(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );

  return `${values.year}-${values.month}-${values.day}`;
}

/**
 * Membuat nomor FPBB unik.
 * Keunikan akhirnya tetap dijaga oleh constraint UNIQUE database.
 */
function generateRequestNumber(): string {
  const date = getJakartaDate().replace(/-/g, "");
  const suffix = randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();

  return `FPBB-${date}-${suffix}`;
}

function throwIfError(error: unknown): void {
  if (error) {
    throw error;
  }
}

/**
 * Mengambil daftar FPBB dan detailnya.
 * Query header dan detail dipisahkan untuk menghindari
 * masalah inferensi relasi Supabase.
 */
export async function findAll(options: PermintaanBahanQuery) {
  const filters: Record<string, string | number> = {};

  if (options.status) {
    filters.status = options.status;
  }

  if (options.pemohon_id !== undefined) {
    filters.pemohon_id = options.pemohon_id;
  }

  const countQuery = supabaseAdmin
    .from(HEADER_TABLE)
    .select("permintaan_id", {
      count: "exact",
      head: true,
    })
    .match(filters);

  let dataQuery = supabaseAdmin
    .from(HEADER_TABLE)
    .select(HEADER_COLUMNS)
    .match(filters)
    .order("permintaan_id", { ascending: true })
    .limit(options.limit + 1);

  if (options.cursor !== undefined) {
    dataQuery = dataQuery.gt("permintaan_id", options.cursor);
  }

  const [countResult, dataResult] = await Promise.all([
    countQuery,
    dataQuery,
  ]);

  throwIfError(countResult.error);
  throwIfError(dataResult.error);

  const rows = (dataResult.data ?? []) as unknown as PermintaanBahanRecord[];

  const hasMore = rows.length > options.limit;
  const headers = rows.slice(0, options.limit);

  if (headers.length === 0) {
    return {
      items: [] as PermintaanBahanWithDetails[],
      total: countResult.count ?? 0,
      nextCursor: null,
    };
  }

  const requestIds = headers.map((item) => item.permintaan_id);

  const { data: detailData, error: detailError } = await supabaseAdmin
    .from(DETAIL_TABLE)
    .select(DETAIL_COLUMNS)
    .in("permintaan_id", requestIds)
    .order("detail_permintaan_id", { ascending: true });

  throwIfError(detailError);

  const details = (detailData ?? []) as unknown as DetailPermintaanBahanRecord[];

  const materialIds = [
    ...new Set(details.map((detail) => detail.bahan_id)),
  ];

  const materials = materialIds.length > 0
    ? await findMaterials(materialIds)
    : [];

  const materialById = new Map(
    materials.map((material) => [material.bahan_id, material]),
  );

  const detailsByRequestId = new Map<
    number,
    PermintaanBahanWithDetails["details"]
  >();

  for (const detail of details) {
    const current = detailsByRequestId.get(detail.permintaan_id) ?? [];

    current.push({
      ...detail,
      bahan: materialById.get(detail.bahan_id) ?? null,
    });

    detailsByRequestId.set(detail.permintaan_id, current);
  }

  const items: PermintaanBahanWithDetails[] = headers.map((header) => ({
    ...header,
    details: detailsByRequestId.get(header.permintaan_id) ?? [],
  }));

  return {
    items,
    total: countResult.count ?? 0,
    nextCursor: hasMore
      ? headers[headers.length - 1]?.permintaan_id ?? null
      : null,
  };
}

/**
 * Mengambil satu FPBB beserta detail dan informasi bahan.
 */
export async function findById(
  id: number,
): Promise<PermintaanBahanWithDetails | null> {
  const { data: headerData, error: headerError } = await supabaseAdmin
    .from(HEADER_TABLE)
    .select(HEADER_COLUMNS)
    .eq("permintaan_id", id)
    .maybeSingle();

  throwIfError(headerError);

  if (!headerData) {
    return null;
  }

  const header = headerData as unknown as PermintaanBahanRecord;

  const { data: detailData, error: detailError } = await supabaseAdmin
    .from(DETAIL_TABLE)
    .select(DETAIL_COLUMNS)
    .eq("permintaan_id", id)
    .order("detail_permintaan_id", { ascending: true });

  throwIfError(detailError);

  const details = (detailData ?? []) as unknown as DetailPermintaanBahanRecord[];

  const materialIds = [
    ...new Set(details.map((detail) => detail.bahan_id)),
  ];

  const materials = materialIds.length > 0
    ? await findMaterials(materialIds)
    : [];

  const materialById = new Map(
    materials.map((material) => [material.bahan_id, material]),
  );

  return {
    ...header,
    details: details.map((detail) => ({
      ...detail,
      bahan: materialById.get(detail.bahan_id) ?? null,
    })),
  };
}

/**
 * Mengambil bahan berdasarkan kumpulan ID.
 */
export async function findMaterials(
  ids: number[],
): Promise<BahanPermintaanRecord[]> {
  if (ids.length === 0) {
    return [];
  }

  const { data, error } = await supabaseAdmin
    .from(MATERIAL_TABLE)
    .select(MATERIAL_COLUMNS)
    .in("bahan_id", ids);

  throwIfError(error);

  return (data ?? []) as unknown as BahanPermintaanRecord[];
}

/**
 * Membuat header dan detail FPBB.
 *
 * Jika penyimpanan detail gagal, header yang baru dibuat
 * akan dihapus sebagai upaya pemulihan.
 */
export async function create(
  input: CreatePermintaanBahanInput,
  actorId: number,
  details: CreateDetailPermintaanBahanRecord[],
): Promise<PermintaanBahanWithDetails> {
  const { details: _inputDetails, ...headerInput } = input;

  const { data: headerData, error: headerError } = await supabaseAdmin
    .from(HEADER_TABLE)
    .insert({
      ...headerInput,
      no_permintaan: generateRequestNumber(),
      tanggal_permintaan: getJakartaDate(),
      pemohon_id: actorId,
      status: "Menunggu Verifikasi Gudang",
      catatan_perubahan: null,
      diverifikasi_oleh: null,
      tanggal_verifikasi: null,
    })
    .select(HEADER_COLUMNS)
    .single();

  throwIfError(headerError);

  const createdHeader = headerData as unknown as PermintaanBahanRecord;

  const detailRows = details.map((detail) => ({
    ...detail,
    permintaan_id: createdHeader.permintaan_id,
  }));

  const { error: detailError } = await supabaseAdmin
    .from(DETAIL_TABLE)
    .insert(detailRows);

  if (detailError) {
    const { error: cleanupError } = await supabaseAdmin
      .from(HEADER_TABLE)
      .delete()
      .eq("permintaan_id", createdHeader.permintaan_id);

    if (cleanupError) {
      throw new Error(
        `Penyimpanan detail FPBB gagal dan pembersihan header juga gagal: ${detailError.message}; ${cleanupError.message}`,
      );
    }

    throw detailError;
  }

  const result = await findById(createdHeader.permintaan_id);

  if (!result) {
    throw new Error("FPBB berhasil disimpan tetapi gagal dibaca kembali");
  }

  return result;
}

/**
 * Menyimpan hasil verifikasi Gudang.
 *
 * Pembaruan detail dilakukan satu per satu.
 * Jika terjadi kegagalan, perubahan detail yang sudah
 * dilakukan akan dicoba untuk dikembalikan.
 */
export async function saveVerification(
  requestId: number,
  actorId: number,
  updates: VerificationDetailUpdate[],
  status: "Terverifikasi" | "Stok Mencukupi" | "Tidak Memenuhi Syarat",
  catatanPerubahan: string | null,
): Promise<PermintaanBahanWithDetails> {
  const updatedIds: number[] = [];

  const rollbackDetails = async () => {
    const rollbackResults = await Promise.allSettled(
      updates
        .filter((item) => updatedIds.includes(item.detail_permintaan_id))
        .map((item) =>
          supabaseAdmin
            .from(DETAIL_TABLE)
            .update({
              stok_tersedia: item.previous_stok_tersedia,
              jumlah_dibeli: item.previous_jumlah_dibeli,
            })
            .eq("detail_permintaan_id", item.detail_permintaan_id)
            .eq("permintaan_id", requestId),
        ),
    );

    return rollbackResults.every(
      (result) =>
        result.status === "fulfilled" && !result.value.error,
    );
  };

  try {
    for (const item of updates) {
      const { data, error } = await supabaseAdmin
        .from(DETAIL_TABLE)
        .update({
          stok_tersedia: item.stok_tersedia,
          jumlah_dibeli: item.jumlah_dibeli,
        })
        .eq("detail_permintaan_id", item.detail_permintaan_id)
        .eq("permintaan_id", requestId)
        .select("detail_permintaan_id")
        .maybeSingle();

      throwIfError(error);

      if (!data) {
        throw new Error(
          `Detail permintaan ${item.detail_permintaan_id} tidak ditemukan`,
        );
      }

      updatedIds.push(item.detail_permintaan_id);
    }

    const { data: headerData, error: headerError } = await supabaseAdmin
      .from(HEADER_TABLE)
      .update({
        status,
        diverifikasi_oleh: actorId,
        tanggal_verifikasi: getJakartaDate(),
        catatan_perubahan: catatanPerubahan,
      })
      .eq("permintaan_id", requestId)
      .eq("status", "Menunggu Verifikasi Gudang")
      .select("permintaan_id")
      .maybeSingle();

    throwIfError(headerError);

    if (!headerData) {
      throw new Error(
        "Status FPBB berubah atau sudah diverifikasi oleh pengguna lain",
      );
    }
  } catch (error) {
    const rollbackSucceeded = await rollbackDetails();

    if (!rollbackSucceeded) {
      throw new Error(
        "Verifikasi gagal dan sebagian perubahan detail tidak berhasil dikembalikan. Periksa data FPBB ini sebelum melanjutkan.",
      );
    }

    throw error;
  }

  const result = await findById(requestId);

  if (!result) {
    throw new Error("Verifikasi tersimpan tetapi FPBB gagal dibaca kembali");
  }

  return result;
}