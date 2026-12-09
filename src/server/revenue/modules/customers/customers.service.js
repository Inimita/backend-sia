/**
 * Business Service — Modul Customers (`pendapatan`)
 * Menegakkan pemisahan duty `sales_orders:write` (profil) vs `sales_orders:approve` (kredit/status),
 * perhitungan batch `activeExposure` (tanpa N+1 query), optimistic locking `expectedVersion`, dan audit log.
 */

import { appendAuditLog } from "../../core-bridge/audit.bridge.js";
import { hasDuty, REVENUE_DUTIES } from "../../core-bridge/auth.bridge.js";
import {
  conflictError,
  forbiddenError,
  notFoundError,
} from "../../lib/errors.js";
import { decodeCursor, sliceCursorPage } from "../../lib/pagination.js";
import {
  validateBigIntPathParam,
  validateWithSchema,
} from "../../lib/validation.js";
import {
  computeBatchCustomerExposure,
  computeSingleCustomerExposure,
} from "./credit-exposure.js";
import {
  buildCustomerInsertRow,
  buildCustomerUpdatePatch,
  mapCustomerRowToDto,
} from "./customers.mapper.js";
import {
  findCustomerById,
  findCustomersPage,
  insertCustomerRow,
  updateCustomerRowWithVersion,
} from "./customers.repository.js";
import {
  CUSTOMER_CREDIT_UPDATE_KEYS,
  CUSTOMER_PROFILE_UPDATE_KEYS,
  createCustomerBodySchema,
  listCustomersQuerySchema,
  updateCustomerBodySchema,
} from "./customers.schema.js";

/**
 * Mengambil daftar customer dengan filter, cursor pagination, & `activeExposure` secara batch (anti N+1).
 * @param {URLSearchParams} searchParams
 */
export async function listCustomers(searchParams) {
  const rawQuery = {
    search: searchParams.get("search") ?? undefined,
    status: searchParams.get("status") ?? undefined,
    customerType: searchParams.get("customerType") ?? undefined,
    region: searchParams.get("region") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
    cursor: searchParams.get("cursor") ?? undefined,
  };

  const query = validateWithSchema(listCustomersQuerySchema, rawQuery);
  const afterCustomerId = decodeCursor(query.cursor);

  const { rows, total } = await findCustomersPage({
    search: query.search,
    status: query.status,
    customerType: query.customerType,
    region: query.region,
    limit: query.limit,
    afterCustomerId,
  });

  const { pageRows, nextCursor } = sliceCursorPage(
    rows,
    query.limit,
    (row) => row.customer_id,
  );

  const exposureMap = await computeBatchCustomerExposure(
    pageRows.map((row) => row.customer_id),
  );

  return {
    items: pageRows.map((row) => {
      const exposure = exposureMap.get(String(row.customer_id));
      return mapCustomerRowToDto(row, exposure?.activeExposureMinor ?? 0);
    }),
    total,
    nextCursor,
  };
}

/**
 * Mengambil detail satu customer beserta `activeExposure` berdasarkan path param `customerId`.
 * @param {unknown} rawCustomerId
 */
export async function getCustomerDetail(rawCustomerId) {
  const customerId = validateBigIntPathParam(rawCustomerId, "customerId");
  const [row, exposure] = await Promise.all([
    findCustomerById(customerId),
    computeSingleCustomerExposure(customerId),
  ]);

  if (!row) {
    throw notFoundError(
      `Customer dengan ID ${customerId} tidak ditemukan.`,
      "CUSTOMER_NOT_FOUND",
    );
  }

  return mapCustomerRowToDto(row, exposure.activeExposureMinor);
}

/**
 * Membuat master customer baru (`POST /api/revenue/customers`).
 * - Registrasi profil standar membutuhkan `sales_orders:write` (default `creditLimit = 0`, `paymentTermDays = 0`).
 * - Jika request langsung menetapkan `creditLimit > 0`, `paymentTermDays > 0`, atau `customerStatus !== "ACTIVE"`,
 *   actor WAJIB memiliki duty `sales_orders:approve` (jika tidak -> 403 DUTY_FORBIDDEN).
 *
 * @param {unknown} rawBody
 * @param {{ userId: string, role: string, active: boolean, cycles: readonly string[], duties: readonly string[] }} actor
 */
export async function createCustomer(rawBody, actor) {
  const input = validateWithSchema(createCustomerBodySchema, rawBody);

  const setsInitialCreditPolicy =
    (input.creditLimit !== undefined && input.creditLimit > 0) ||
    (input.paymentTermDays !== undefined && input.paymentTermDays > 0) ||
    (input.customerStatus !== undefined && input.customerStatus !== "ACTIVE");

  if (
    setsInitialCreditPolicy &&
    !hasDuty(actor, REVENUE_DUTIES.SALES_ORDERS_APPROVE)
  ) {
    throw forbiddenError(
      "Pengaturan creditLimit > 0, paymentTermDays > 0, atau status kredit non-standar hanya diizinkan bagi pemegang duty \"sales_orders:approve\".",
      "DUTY_FORBIDDEN",
    );
  }

  const insertRow = buildCustomerInsertRow(input);
  const createdRow = await insertCustomerRow(insertRow);
  const createdDto = mapCustomerRowToDto(createdRow, 0);

  await appendAuditLog({
    actor,
    action: "CUSTOMER_CREATED",
    entityType: "customers",
    entityId: createdDto.customerId,
    before: null,
    after: createdDto,
  });

  return createdDto;
}

/**
 * Memperbarui profil dan/atau kebijakan kredit customer (`PATCH /api/revenue/customers/[customerId]`).
 * - Field profil umum membutuhkan `sales_orders:write`.
 * - Field kredit (`creditLimit`, `paymentTermDays`, `customerStatus`) membutuhkan `sales_orders:approve`.
 * - Optimistic locking wajib melalui `expectedVersion` (`409 VERSION_CONFLICT` jika tidak cocok).
 *
 * @param {unknown} rawCustomerId
 * @param {unknown} rawBody
 * @param {{ userId: string, role: string, active: boolean, cycles: readonly string[], duties: readonly string[] }} actor
 */
export async function updateCustomer(rawCustomerId, rawBody, actor) {
  const customerId = validateBigIntPathParam(rawCustomerId, "customerId");
  const patchInput = validateWithSchema(updateCustomerBodySchema, rawBody);

  const modifiesProfile = CUSTOMER_PROFILE_UPDATE_KEYS.some(
    (key) => patchInput[key] !== undefined,
  );
  const modifiesCredit = CUSTOMER_CREDIT_UPDATE_KEYS.some(
    (key) => patchInput[key] !== undefined,
  );

  if (modifiesProfile && !hasDuty(actor, REVENUE_DUTIES.SALES_ORDERS_WRITE)) {
    throw forbiddenError(
      "Perubahan data profil customer membutuhkan duty \"sales_orders:write\" pada siklus pendapatan.",
      "DUTY_FORBIDDEN",
    );
  }

  if (modifiesCredit && !hasDuty(actor, REVENUE_DUTIES.SALES_ORDERS_APPROVE)) {
    throw forbiddenError(
      "Perubahan creditLimit, paymentTermDays, atau customerStatus membutuhkan duty \"sales_orders:approve\" pada siklus pendapatan.",
      "DUTY_FORBIDDEN",
    );
  }

  const [existingRow, exposure] = await Promise.all([
    findCustomerById(customerId),
    computeSingleCustomerExposure(customerId),
  ]);

  if (!existingRow) {
    throw notFoundError(
      `Customer dengan ID ${customerId} tidak ditemukan.`,
      "CUSTOMER_NOT_FOUND",
    );
  }

  if (Number(existingRow.version) !== patchInput.expectedVersion) {
    throw conflictError(
      `Konflik versi pada Customer #${customerId}: expectedVersion=${patchInput.expectedVersion}, versi saat ini=${existingRow.version}.`,
      "VERSION_CONFLICT",
    );
  }

  const dbPatch = buildCustomerUpdatePatch(patchInput);
  const updatedRow = await updateCustomerRowWithVersion(
    customerId,
    patchInput.expectedVersion,
    dbPatch,
  );

  if (!updatedRow) {
    throw conflictError(
      `Konflik versi paralel pada Customer #${customerId}. Silakan muat ulang data terbaru.`,
      "VERSION_CONFLICT",
    );
  }

  const beforeDto = mapCustomerRowToDto(
    existingRow,
    exposure.activeExposureMinor,
  );
  const afterDto = mapCustomerRowToDto(
    updatedRow,
    exposure.activeExposureMinor,
  );

  const auditAction =
    modifiesCredit && modifiesProfile
      ? "CUSTOMER_PROFILE_AND_CREDIT_UPDATED"
      : modifiesCredit
        ? "CUSTOMER_CREDIT_UPDATED"
        : "CUSTOMER_PROFILE_UPDATED";

  await appendAuditLog({
    actor,
    action: auditAction,
    entityType: "customers",
    entityId: afterDto.customerId,
    before: beforeDto,
    after: afterDto,
    metadata: {
      expectedVersion: patchInput.expectedVersion,
      newVersion: afterDto.version,
    },
  });

  return afterDto;
}
