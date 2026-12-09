/**
 * Repository Akses Data & Transaksi Atomik — Modul Delivery Orders (UC4)
 * Mendukung penuh RPC PL/pgSQL atomik (`011_delivery_orders_uc4.sql`) termasuk
 * `public.revenue_stock_movements`, disertai fallback kompensasi otomatis terhadap `010`.
 */

import {
  minorToNumericString,
  numericStringToMinor,
} from "../../core-bridge/money.bridge.js";
import { getSupabaseAdmin } from "../../infra/supabase-admin.js";
import { toUtcIsoTimestamp } from "../../lib/dates.js";
import {
  badRequestError,
  conflictError,
  mapDatabaseError,
  notFoundError,
  unprocessableError,
} from "../../lib/errors.js";

const DO_RELATIONAL_SELECT = [
  "*",
  "sales_orders(so_id, so_number, customer_id, order_status, created_by, customers(customer_id, customer_code, customer_name))",
  "delivery_details(do_detail_id, do_id, product_id, qty_shipped)",
  "delivery_allocations(*, carriers(carrier_id, carrier_code, carrier_name, status))",
].join(", ");

function getDoExtendedMetaCache() {
  if (!globalThis.__revenueDoExtendedMetaCache) {
    globalThis.__revenueDoExtendedMetaCache = new Map();
  }
  return globalThis.__revenueDoExtendedMetaCache;
}

export function saveDoExtendedMetaOverlay(doId, patch) {
  const store = getDoExtendedMetaCache();
  const key = String(doId);
  const existing = store.get(key) ?? {};
  store.set(key, { ...existing, ...patch });
}

export function getDoExtendedMetaOverlay(doId) {
  return getDoExtendedMetaCache().get(String(doId)) ?? null;
}

function isMissingRpcFunctionError(error) {
  if (!error) return false;
  const code = String(error.code ?? "");
  const msg = String(error.message ?? "").toLowerCase();
  return (
    code === "PGRST202" ||
    code === "42883" ||
    msg.includes("could not find the function")
  );
}

function isMissingTableError(error) {
  if (!error) return false;
  const code = String(error.code ?? "");
  const msg = String(error.message ?? "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("revenue_stock_movements")
  );
}

function mapCustomRpcError(rpcError) {
  const code = String(rpcError?.code ?? "");
  const msg = String(rpcError?.message ?? "");

  if (code === "P0002") {
    if (msg.includes("CARRIER_NOT_FOUND")) {
      return notFoundError("Carrier tidak ditemukan.", "CARRIER_NOT_FOUND");
    }
    if (msg.includes("DELIVERY_ORDER_NOT_FOUND")) {
      return notFoundError(
        "Delivery Order tidak ditemukan.",
        "DELIVERY_ORDER_NOT_FOUND",
      );
    }
    return notFoundError(
      "Sales Order tidak ditemukan.",
      "SALES_ORDER_NOT_FOUND",
    );
  }

  if (code === "P0003") {
    if (msg.includes("CARRIER_INACTIVE")) {
      return conflictError(
        "Carrier sedang tidak berstatus ACTIVE.",
        "CARRIER_INACTIVE",
      );
    }
    if (msg.includes("INVALID_DO_STATUS")) {
      return conflictError(
        `Delivery Order tidak berada dalam status siap ditandatangani (${msg}).`,
        "INVALID_DO_STATUS",
      );
    }
    return conflictError(
      `Sales Order harus berstatus CONFIRMED atau PARTIALLY_DELIVERED sebelum dapat dikirim (${msg}).`,
      "INVALID_SO_STATUS",
    );
  }

  if (code === "P0004") {
    return badRequestError(
      msg.replace(/^OVER_SHIPMENT_NOT_ALLOWED:\s*/i, "") ||
        "Kuantitas pengiriman melebihi sisa kuantitas pesanan pada Sales Order.",
      "OVER_SHIPMENT_NOT_ALLOWED",
    );
  }

  if (code === "P0005") {
    return conflictError(
      "Konflik versi Delivery Order. Silakan muat ulang data terbaru.",
      "VERSION_CONFLICT",
    );
  }

  if (code === "P0006") {
    return unprocessableError(
      "Tanggal tanda tangan Signed DO tidak boleh lebih awal dari deliveryDate.",
      "INVALID_SIGNED_DATE",
      { signedAt: ["Tanggal tanda tangan lebih awal dari tanggal pengiriman."] },
    );
  }

  return mapDatabaseError(rpcError);
}

/**
 * Mengambil konteks Sales Order, detail item pesanan, dan histori pengiriman aktif.
 * @param {number | string} salesOrderId
 */
export async function findSalesOrderShipmentContext(salesOrderId) {
  const supabase = getSupabaseAdmin();
  const soIdStr = String(salesOrderId);

  const { data: soRow, error: soError } = await supabase
    .from("sales_orders")
    .select(
      "so_id, so_number, customer_id, order_status, credit_status, version",
    )
    .eq("so_id", soIdStr)
    .maybeSingle();

  if (soError) throw mapDatabaseError(soError);
  if (!soRow) return null;

  const [detailsResult, activeDosResult] = await Promise.all([
    supabase
      .from("sales_order_details")
      .select("so_detail_id, so_id, product_id, quantity, unit_price")
      .eq("so_id", soIdStr)
      .order("so_detail_id", { ascending: true }),
    supabase
      .from("delivery_orders")
      .select("do_id, delivery_status")
      .eq("so_id", soIdStr)
      .neq("delivery_status", "CANCELLED"),
  ]);

  if (detailsResult.error) throw mapDatabaseError(detailsResult.error);
  if (activeDosResult.error) throw mapDatabaseError(activeDosResult.error);

  const activeDos = activeDosResult.data ?? [];
  const activeDoIds = activeDos.map((d) => d.do_id);

  /** @type {Array<{ do_id: any, product_id: any, qty_shipped: number }>} */
  let shippedDetails = [];
  if (activeDoIds.length > 0) {
    const shippedRes = await supabase
      .from("delivery_details")
      .select("do_id, product_id, qty_shipped")
      .in("do_id", activeDoIds);

    if (shippedRes.error) throw mapDatabaseError(shippedRes.error);
    shippedDetails = shippedRes.data ?? [];
  }

  return {
    soRow,
    soDetailRows: detailsResult.data ?? [],
    activeDos,
    shippedDetails,
  };
}

/**
 * Mencari atau mendaftarkan armada (`public.carriers`) berdasarkan `carrierId` atau objek `carrier`.
 */
export async function resolveOrEnsureCarrier({ carrierId, carrier }) {
  const effectiveId = carrierId ?? carrier?.carrierId;
  const supabase = getSupabaseAdmin();

  if (effectiveId !== undefined) {
    const { data, error } = await supabase
      .from("carriers")
      .select("carrier_id, carrier_code, carrier_name, status")
      .eq("carrier_id", String(effectiveId))
      .maybeSingle();

    if (error) throw mapDatabaseError(error);
    if (!data) {
      throw notFoundError(
        `Carrier dengan ID ${effectiveId} tidak ditemukan.`,
        "CARRIER_NOT_FOUND",
      );
    }
    if (data.status !== "ACTIVE") {
      throw conflictError(
        `Carrier "${data.carrier_name}" sedang berstatus ${data.status}.`,
        "CARRIER_INACTIVE",
      );
    }

    return {
      carrierId: Number(data.carrier_id),
      carrierCode: data.carrier_code,
      carrierName: data.carrier_name,
      vehiclePlate: carrier?.vehiclePlate ?? null,
      driverName: carrier?.driverName ?? null,
      trackingNumber: carrier?.trackingNumber ?? null,
      route: carrier?.route ?? "STANDARD",
    };
  }

  if (carrier?.carrierName) {
    const derivedCode =
      carrier.carrierCode ??
      (carrier.carrierName
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40) || "CUSTOM-CARRIER");

    const { data: existingByCode, error: findErr } = await supabase
      .from("carriers")
      .select("carrier_id, carrier_code, carrier_name, status")
      .eq("carrier_code", derivedCode)
      .maybeSingle();

    if (findErr) throw mapDatabaseError(findErr);

    if (existingByCode) {
      if (existingByCode.status !== "ACTIVE") {
        throw conflictError(
          `Carrier "${existingByCode.carrier_name}" sedang berstatus ${existingByCode.status}.`,
          "CARRIER_INACTIVE",
        );
      }
      return {
        carrierId: Number(existingByCode.carrier_id),
        carrierCode: existingByCode.carrier_code,
        carrierName: existingByCode.carrier_name,
        vehiclePlate: carrier.vehiclePlate ?? null,
        driverName: carrier.driverName ?? null,
        trackingNumber: carrier.trackingNumber ?? null,
        route: carrier.route ?? "STANDARD",
      };
    }

    const { data: createdCarrier, error: insertErr } = await supabase
      .from("carriers")
      .insert({
        carrier_code: derivedCode,
        carrier_name: carrier.carrierName,
        status: "ACTIVE",
      })
      .select("carrier_id, carrier_code, carrier_name, status")
      .single();

    if (insertErr) throw mapDatabaseError(insertErr);

    return {
      carrierId: Number(createdCarrier.carrier_id),
      carrierCode: createdCarrier.carrier_code,
      carrierName: createdCarrier.carrier_name,
      vehiclePlate: carrier.vehiclePlate ?? null,
      driverName: carrier.driverName ?? null,
      trackingNumber: carrier.trackingNumber ?? null,
      route: carrier.route ?? "STANDARD",
    };
  }

  return null;
}

/**
 * Mengeksekusi transaksi pembuatan DO + detail + revenue_stock_movements + alokasi carrier + update status SO.
 */
export async function createDeliveryOrderAtomicTx({
  soId,
  expectedSoVersion,
  newSoStatus,
  doNumber,
  deliveryDate,
  actorUserId,
  warehouseId,
  notes,
  items,
  loadAmountMinor,
  resolvedCarrier,
}) {
  const supabase = getSupabaseAdmin();

  const rpcPayload = {
    p_so_id: Number(soId),
    p_do_number: doNumber,
    p_delivery_date: deliveryDate,
    p_actor_id: actorUserId,
    p_notes: notes ?? null,
    p_items: items.map((item) => ({
      product_id: item.productId,
      qty_shipped: item.qtyShipped,
      unit_cost: minorToNumericString(item.unitCostMinor ?? 0, "unitCost"),
    })),
    p_carrier_id: resolvedCarrier?.carrierId ?? null,
    p_route: resolvedCarrier?.route ?? "STANDARD",
    p_vehicle_plate: resolvedCarrier?.vehiclePlate ?? null,
    p_driver_name: resolvedCarrier?.driverName ?? null,
    p_tracking_number: resolvedCarrier?.trackingNumber ?? null,
    p_warehouse_id:
      warehouseId !== null && warehouseId !== undefined
        ? String(warehouseId)
        : null,
  };

  const rpcResult = await supabase.rpc(
    "rev_create_delivery_order_tx",
    rpcPayload,
  );

  if (!rpcResult.error) {
    const doId = Number(rpcResult.data?.do_id);
    saveDoExtendedMetaOverlay(doId, {
      createdByUserId: actorUserId,
      notes: notes ?? null,
      carrier: resolvedCarrier ? { ...resolvedCarrier, loadAmountMinor } : null,
    });
    return { doId };
  }

  if (!isMissingRpcFunctionError(rpcResult.error)) {
    throw mapCustomRpcError(rpcResult.error);
  }

  // Fallback kompatibel skema dasar 010 dengan rollback kompensasi penuh
  const dispatchedAt = new Date().toISOString();
  const { data: createdDo, error: doInsertErr } = await supabase
    .from("delivery_orders")
    .insert({
      so_id: Number(soId),
      do_number: doNumber,
      delivery_date: deliveryDate,
      delivery_status: "IN_TRANSIT",
    })
    .select("do_id")
    .single();

  if (doInsertErr) throw mapDatabaseError(doInsertErr);
  const createdDoId = createdDo.do_id;

  try {
    const detailInsertRows = items.map((item) => ({
      do_id: createdDoId,
      product_id: item.productId,
      qty_shipped: item.qtyShipped,
    }));

    const { error: detailsErr } = await supabase
      .from("delivery_details")
      .insert(detailInsertRows);
    if (detailsErr) throw mapDatabaseError(detailsErr);

    if (resolvedCarrier && loadAmountMinor > 0) {
      const { error: allocErr } = await supabase
        .from("delivery_allocations")
        .insert({
          so_id: Number(soId),
          do_id: createdDoId,
          carrier_id: resolvedCarrier.carrierId,
          schedule_date: deliveryDate,
          route: resolvedCarrier.route || "STANDARD",
          load_amount: minorToNumericString(loadAmountMinor, "loadAmount"),
          confirmation_status: "CONFIRMED",
        });
      if (allocErr) throw mapDatabaseError(allocErr);
    }

    const { data: updatedSo, error: soUpdErr } = await supabase
      .from("sales_orders")
      .update({
        order_status: newSoStatus,
        version: expectedSoVersion + 1,
      })
      .eq("so_id", String(soId))
      .eq("version", expectedSoVersion)
      .select("so_id")
      .maybeSingle();

    if (soUpdErr) throw mapDatabaseError(soUpdErr);
    if (!updatedSo) {
      throw conflictError(
        "Konflik perubahan paralel pada Sales Order saat menerbitkan Delivery Order.",
        "VERSION_CONFLICT",
      );
    }

    saveDoExtendedMetaOverlay(createdDoId, {
      createdByUserId: actorUserId,
      dispatchedAt,
      notes: notes ?? null,
      carrier: resolvedCarrier ? { ...resolvedCarrier, loadAmountMinor } : null,
    });

    return { doId: Number(createdDoId) };
  } catch (fallbackErr) {
    await supabase
      .from("delivery_allocations")
      .delete()
      .eq("do_id", createdDoId);
    await supabase.from("delivery_orders").delete().eq("do_id", createdDoId);
    throw fallbackErr;
  }
}

/**
 * Mengeksekusi konfirmasi Signed DO & pembaruan status SO (`DELIVERED` bila lengkap) secara atomik.
 */
export async function signDeliveryOrderAtomicTx({
  doId,
  currentDoVersion,
  expectedVersion,
  soId,
  receiverName,
  proofUrl,
  signedDoDate,
  signedAtIso,
  actorUserId,
  notes,
}) {
  const supabase = getSupabaseAdmin();

  const rpcResult = await supabase.rpc("rev_sign_delivery_order_tx", {
    p_do_id: Number(doId),
    p_receiver_name: receiverName,
    p_proof_url: proofUrl,
    p_signed_do_date: signedDoDate,
    p_signed_at: signedAtIso,
    p_actor_id: actorUserId,
    p_notes: notes ?? null,
    p_expected_version: expectedVersion ?? null,
  });

  if (!rpcResult.error) {
    saveDoExtendedMetaOverlay(doId, {
      signedByUserId: actorUserId,
      signNotes: notes ?? null,
    });
    return rpcResult.data;
  }

  if (!isMissingRpcFunctionError(rpcResult.error)) {
    throw mapCustomRpcError(rpcResult.error);
  }

  const lockVersion = expectedVersion ?? currentDoVersion;
  const { data: updatedDo, error: updDoErr } = await supabase
    .from("delivery_orders")
    .update({
      delivery_status: "SIGNED",
      signed_by_name: receiverName,
      signed_do_file: proofUrl,
      signed_do_date: signedDoDate,
      signed_at: signedAtIso,
      version: lockVersion + 1,
    })
    .eq("do_id", String(doId))
    .eq("delivery_status", "IN_TRANSIT")
    .eq("version", lockVersion)
    .select("do_id, so_id")
    .maybeSingle();

  if (updDoErr) throw mapDatabaseError(updDoErr);
  if (!updatedDo) {
    throw conflictError(
      "Delivery Order telah berubah status atau versi oleh transaksi paralel.",
      "INVALID_DO_STATUS",
    );
  }

  const ctx = await findSalesOrderShipmentContext(soId);
  if (ctx) {
    const totalOrdered = ctx.soDetailRows.reduce(
      (sum, r) => sum + Number(r.quantity),
      0,
    );
    const signedDoIdSet = new Set(
      ctx.activeDos
        .filter((d) => d.delivery_status === "SIGNED")
        .map((d) => String(d.do_id)),
    );
    const unsignedActiveCount = ctx.activeDos.filter(
      (d) => d.delivery_status !== "SIGNED",
    ).length;
    const totalSignedQty = ctx.shippedDetails
      .filter((dd) => signedDoIdSet.has(String(dd.do_id)))
      .reduce((sum, dd) => sum + Number(dd.qty_shipped), 0);

    if (
      totalOrdered > 0 &&
      totalSignedQty >= totalOrdered &&
      unsignedActiveCount === 0
    ) {
      await supabase
        .from("sales_orders")
        .update({
          order_status: "DELIVERED",
          version: Number(ctx.soRow.version) + 1,
        })
        .eq("so_id", String(soId));
    }
  }

  saveDoExtendedMetaOverlay(doId, {
    signedByUserId: actorUserId,
    signNotes: notes ?? null,
  });

  return { do_id: Number(doId), so_id: Number(soId) };
}

/**
 * Mengambil entri `public.revenue_stock_movements` secara batch berdasarkan `doIds` (jika tabel 011 tersedia).
 * Mengembalikan `null` jika tabel `011` belum terpasang agar service dapat fallback ke `inventory.bridge.js`.
 * @param {Array<number | string>} doIds
 */
export async function findPersistedStockMovementsByDoIds(doIds) {
  const uniqueDoIds = [
    ...new Set((doIds ?? []).map((id) => String(id)).filter(Boolean)),
  ];
  /** @type {Map<string, Array<Record<string, any>>>>} */
  const grouped = new Map();
  if (uniqueDoIds.length === 0) return grouped;

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("revenue_stock_movements")
    .select(
      "movement_id, movement_code, do_id, so_id, product_id, warehouse_id, movement_type, quantity, unit_cost, created_by, created_at",
    )
    .in("do_id", uniqueDoIds)
    .order("movement_id", { ascending: true });

  if (error) {
    if (isMissingTableError(error)) {
      return null;
    }
    throw mapDatabaseError(error);
  }

  for (const row of data ?? []) {
    const key = String(row.do_id);
    const list = grouped.get(key) ?? [];
    list.push({
      movementId: Number(row.movement_id),
      movementCode: row.movement_code,
      movementType: row.movement_type,
      referenceType: "DELIVERY_ORDER",
      doId: Number(row.do_id),
      soId: Number(row.so_id),
      warehouseId: row.warehouse_id ?? null,
      productId: Number(row.product_id),
      quantity: Number(row.quantity),
      qtyShipped: Number(row.quantity),
      unitCostMinor: numericStringToMinor(row.unit_cost, "unitCost"),
      createdByUserId: row.created_by,
      createdAt: toUtcIsoTimestamp(row.created_at),
    });
    grouped.set(key, list);
  }

  return grouped;
}

/**
 * Mengambil peta detail item SO (`product_id -> { soDetailId, unitPriceMinor, orderedQty }`) secara batch.
 * @param {Array<number | string>} soIds
 */
export async function findSalesOrderDetailMapBySoIds(soIds) {
  const uniqueSoIds = [
    ...new Set((soIds ?? []).map((id) => String(id)).filter(Boolean)),
  ];
  /** @type {Map<string, Map<string, { soDetailId: number, unitPriceMinor: number, orderedQty: number }>>} */
  const bySoMap = new Map();
  if (uniqueSoIds.length === 0) return bySoMap;

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("sales_order_details")
    .select("so_detail_id, so_id, product_id, quantity, unit_price")
    .in("so_id", uniqueSoIds);

  if (error) throw mapDatabaseError(error);

  for (const row of data ?? []) {
    const soKey = String(row.so_id);
    let prodMap = bySoMap.get(soKey);
    if (!prodMap) {
      prodMap = new Map();
      bySoMap.set(soKey, prodMap);
    }
    prodMap.set(String(row.product_id), {
      soDetailId: Number(row.so_detail_id),
      unitPriceMinor: numericStringToMinor(row.unit_price, "unitPrice"),
      orderedQty: Number(row.quantity),
    });
  }

  return bySoMap;
}

/**
 * Mengambil satu Delivery Order lengkap beserta relasinya berdasarkan `do_id`.
 * @param {string} doId
 */
export async function findDeliveryOrderById(doId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("delivery_orders")
    .select(DO_RELATIONAL_SELECT)
    .eq("do_id", doId)
    .maybeSingle();

  if (error) throw mapDatabaseError(error);
  return data ?? null;
}

/**
 * Mengambil halaman daftar Delivery Orders secara batch (O(1) query, mendukung `page` maupun `cursor`).
 */
export async function findDeliveryOrdersPage({
  salesOrderId,
  customerId,
  status,
  page,
  limit,
  afterDoId,
}) {
  const supabase = getSupabaseAdmin();

  /** @type {string[] | null} */
  let customerSoIds = null;
  if (customerId) {
    const { data: custSos, error: custSoErr } = await supabase
      .from("sales_orders")
      .select("so_id")
      .eq("customer_id", customerId);

    if (custSoErr) throw mapDatabaseError(custSoErr);
    customerSoIds = (custSos ?? []).map((row) => String(row.so_id));
    if (customerSoIds.length === 0) {
      return { rows: [], total: 0 };
    }
  }

  const applyFilters = (q) => {
    let builder = q;
    if (salesOrderId) {
      builder = builder.eq("so_id", salesOrderId);
    }
    if (customerSoIds !== null) {
      builder = builder.in("so_id", customerSoIds);
    }
    if (status) {
      builder = builder.eq("delivery_status", status);
    }
    return builder;
  };

  const countQuery = applyFilters(
    supabase
      .from("delivery_orders")
      .select("do_id", { count: "exact", head: true }),
  );

  let dataQuery = applyFilters(
    supabase.from("delivery_orders").select(DO_RELATIONAL_SELECT),
  ).order("do_id", { ascending: true });

  if (afterDoId !== null) {
    dataQuery = dataQuery.gt("do_id", afterDoId).limit(limit + 1);
  } else if (page !== undefined && page > 1) {
    const startOffset = (page - 1) * limit;
    dataQuery = dataQuery.range(startOffset, startOffset + limit);
  } else {
    dataQuery = dataQuery.limit(limit + 1);
  }

  const [countResult, dataResult] = await Promise.all([countQuery, dataQuery]);

  if (countResult.error) throw mapDatabaseError(countResult.error);
  if (dataResult.error) throw mapDatabaseError(dataResult.error);

  return {
    rows: dataResult.data ?? [],
    total: countResult.count ?? 0,
  };
}
