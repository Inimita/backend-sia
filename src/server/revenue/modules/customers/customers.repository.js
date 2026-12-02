/**
 * Repository Akses Data `public.customers` via Supabase Admin Client
 */

import { getSupabaseAdmin } from "../../infra/supabase-admin.js";
import { mapDatabaseError } from "../../lib/errors.js";

const CUSTOMER_COLUMNS = [
  "customer_id",
  "customer_code",
  "customer_name",
  "billing_address",
  "shipping_address",
  "tax_id",
  "customer_type",
  "region",
  "payment_term_days",
  "credit_limit",
  "customer_status",
  "version",
  "created_at",
  "updated_at",
].join(", ");

/**
 * Menyanitasi kata kunci pencarian sebelum dimasukkan ke ekspresi `.or()` PostgREST.
 * @param {string | undefined} rawSearch
 */
function sanitizeSearchKeyword(rawSearch) {
  if (!rawSearch) return "";
  return rawSearch.replace(/[,%()]/g, " ").trim();
}

function applyListFilters(queryBuilder, filters) {
  let q = queryBuilder;

  if (filters.status) {
    q = q.eq("customer_status", filters.status);
  }
  if (filters.customerType) {
    q = q.eq("customer_type", filters.customerType);
  }
  if (filters.region) {
    q = q.ilike("region", filters.region);
  }

  const keyword = sanitizeSearchKeyword(filters.search);
  if (keyword) {
    q = q.or(
      `customer_code.ilike.%${keyword}%,customer_name.ilike.%${keyword}%`,
    );
  }

  return q;
}

/**
 * Mengambil daftar customer terfilter dengan total eksak dan cursor berbasis `customer_id`.
 * @param {{
 *   search?: string,
 *   status?: string,
 *   customerType?: string,
 *   region?: string,
 *   limit: number,
 *   afterCustomerId: string | null
 * }} params
 */
export async function findCustomersPage({
  search,
  status,
  customerType,
  region,
  limit,
  afterCustomerId,
}) {
  const supabase = getSupabaseAdmin();
  const filters = { search, status, customerType, region };

  // Hitung total seluruh baris yang cocok dengan filter (konsisten di semua halaman cursor)
  const countQuery = applyListFilters(
    supabase
      .from("customers")
      .select("customer_id", { count: "exact", head: true }),
    filters,
  );

  let dataQuery = applyListFilters(
    supabase.from("customers").select(CUSTOMER_COLUMNS),
    filters,
  )
    .order("customer_id", { ascending: true })
    .limit(limit + 1);

  if (afterCustomerId !== null) {
    dataQuery = dataQuery.gt("customer_id", afterCustomerId);
  }

  const [countResult, dataResult] = await Promise.all([countQuery, dataQuery]);

  if (countResult.error) {
    throw mapDatabaseError(countResult.error);
  }
  if (dataResult.error) {
    throw mapDatabaseError(dataResult.error);
  }

  return {
    rows: dataResult.data ?? [],
    total: countResult.count ?? 0,
  };
}

/**
 * Mencari satu baris customer berdasarkan `customer_id` (validated positive BIGINT string).
 * @param {string} customerId
 */
export async function findCustomerById(customerId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("customers")
    .select(CUSTOMER_COLUMNS)
    .eq("customer_id", customerId)
    .maybeSingle();

  if (error) {
    throw mapDatabaseError(error);
  }

  return data ?? null;
}

/**
 * Menyimpan baris customer baru ke `public.customers`.
 * @param {Record<string, any>} insertRow
 */
export async function insertCustomerRow(insertRow) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("customers")
    .insert(insertRow)
    .select(CUSTOMER_COLUMNS)
    .single();

  if (error) {
    throw mapDatabaseError(error);
  }

  return data;
}

/**
 * Melakukan update atomik dengan optimistic locking (`WHERE customer_id = :id AND version = :expectedVersion`).
 * Mengembalikan `null` apabila tidak ada baris yang cocok (mis. versi sudah berubah karena transaksi paralel).
 * @param {string} customerId
 * @param {number} expectedVersion
 * @param {Record<string, any>} updatePatch
 */
export async function updateCustomerRowWithVersion(
  customerId,
  expectedVersion,
  updatePatch,
) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("customers")
    .update(updatePatch)
    .eq("customer_id", customerId)
    .eq("version", expectedVersion)
    .select(CUSTOMER_COLUMNS)
    .maybeSingle();

  if (error) {
    throw mapDatabaseError(error);
  }

  return data ?? null;
}
