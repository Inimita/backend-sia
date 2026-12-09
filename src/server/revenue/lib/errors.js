/**
 * Hirarki Error & Pemetaan Error Database — Siklus Pendapatan (`pendapatan`)
 * Mematuhi kontrak format error: { code, message, fieldErrors }
 */

export class RevenueError extends Error {
  /**
   * @param {{ status: number, code: string, message: string, fieldErrors?: Record<string, string[]> }} params
   */
  constructor({ status, code, message, fieldErrors = {} }) {
    super(message);
    this.name = "RevenueError";
    this.status = status;
    this.code = code;
    this.fieldErrors =
      fieldErrors && typeof fieldErrors === "object" && !Array.isArray(fieldErrors)
        ? fieldErrors
        : {};
  }
}

export function badRequestError(
  message = "Permintaan tidak valid.",
  code = "BAD_REQUEST",
  fieldErrors = {},
) {
  return new RevenueError({ status: 400, code, message, fieldErrors });
}

export function unauthenticatedError(
  message = "Sesi tidak valid atau belum terautentikasi.",
  code = "UNAUTHENTICATED",
) {
  return new RevenueError({ status: 401, code, message });
}

export function forbiddenError(
  message = "Anda tidak memiliki izin untuk menjalankan aksi ini.",
  code = "FORBIDDEN",
) {
  return new RevenueError({ status: 403, code, message });
}

export function sodViolationError(
  message = "Pelanggaran Separation of Duties: pembuat dokumen tidak boleh menyetujui atau memvalidasi dokumennya sendiri.",
) {
  return new RevenueError({
    status: 403,
    code: "SOD_VIOLATION",
    message,
  });
}

export function notFoundError(
  message = "Data yang diminta tidak ditemukan.",
  code = "RESOURCE_NOT_FOUND",
) {
  return new RevenueError({ status: 404, code, message });
}

export function conflictError(
  message = "Konflik perubahan data. Silakan muat ulang versi terbaru.",
  code = "VERSION_CONFLICT",
  fieldErrors = {},
) {
  return new RevenueError({ status: 409, code, message, fieldErrors });
}

export function unprocessableError(
  message = "Permintaan tidak dapat diproses karena melanggar validasi atau aturan bisnis.",
  code = "UNPROCESSABLE_ENTITY",
  fieldErrors = {},
) {
  return new RevenueError({ status: 422, code, message, fieldErrors });
}

export function serviceUnavailableError(
  message = "Adaptor modul Core belum terhubung pada lingkungan ini.",
  code = "CORE_BRIDGE_NOT_CONNECTED",
) {
  return new RevenueError({ status: 503, code, message });
}

/**
 * Memetakan error PostgreSQL / PostgREST Supabase ke RevenueError standar
 * tanpa membocorkan detail skema internal ke klien.
 * @param {any} dbError
 */
export function mapDatabaseError(dbError) {
  if (!dbError) {
    return new RevenueError({
      status: 500,
      code: "DATABASE_ERROR",
      message: "Terjadi kesalahan yang tidak diketahui pada database.",
    });
  }

  if (dbError instanceof RevenueError) {
    return dbError;
  }

  const pgCode = String(dbError.code ?? "");
  const rawMessage = String(dbError.message ?? "");
  const rawDetails = String(dbError.details ?? "");
  const combined = `${rawMessage} ${rawDetails}`.toLowerCase();

  // 23505: unique_violation
  if (pgCode === "23505") {
    if (combined.includes("customer_code")) {
      return conflictError(
        "Kode customer sudah digunakan oleh customer lain.",
        "DUPLICATE_CUSTOMER_CODE",
        { customerCode: ["Kode customer sudah terdaftar."] },
      );
    }
    if (combined.includes("tax_id")) {
      return conflictError(
        "NPWP / Tax ID sudah terdaftar pada customer lain.",
        "DUPLICATE_TAX_ID",
        { taxId: ["NPWP / Tax ID sudah terdaftar."] },
      );
    }
    if (combined.includes("so_number")) {
      return conflictError(
        "Nomor Sales Order sudah digunakan oleh dokumen lain.",
        "DUPLICATE_SO_NUMBER",
        { soNumber: ["Nomor Sales Order sudah terdaftar."] },
      );
    }
    if (combined.includes("do_number")) {
      return conflictError(
        "Nomor Delivery Order sudah digunakan oleh dokumen lain.",
        "DUPLICATE_DO_NUMBER",
        { doNumber: ["Nomor Delivery Order sudah terdaftar."] },
      );
    }
    if (combined.includes("carrier_code")) {
      return conflictError(
        "Kode Carrier sudah terdaftar.",
        "DUPLICATE_CARRIER_CODE",
        { carrierCode: ["Kode Carrier sudah digunakan."] },
      );
    }
    if (combined.includes("invoice_number")) {
      return conflictError(
        "Nomor Invoice sudah digunakan oleh faktur lain.",
        "DUPLICATE_INVOICE_NUMBER",
        { invoiceNumber: ["Nomor Invoice sudah terdaftar."] },
      );
    }
    if (combined.includes("efaktur_number")) {
      return conflictError(
        "Nomor e-Faktur sudah terdaftar pada faktur lain.",
        "DUPLICATE_EFAKTUR_NUMBER",
        { efakturNumber: ["Nomor e-Faktur sudah digunakan."] },
      );
    }
    if (combined.includes("invoices_do_id_key")) {
      return conflictError(
        "Delivery Order tersebut sudah pernah ditagih pada faktur aktif.",
        "DO_ALREADY_INVOICED",
      );
    }
    if (combined.includes("receipt_number")) {
      return conflictError(
        "Nomor Cash Receipt sudah digunakan oleh penerimaan kas lain.",
        "DUPLICATE_RECEIPT_NUMBER",
        { receiptNumber: ["Nomor Cash Receipt sudah terdaftar."] },
      );
    }
    if (combined.includes("bank_reference_number") || combined.includes("bank_ref_unique")) {
      return conflictError(
        "Nomor referensi transfer bank sudah terdaftar pada penerimaan kas lain.",
        "DUPLICATE_BANK_REFERENCE",
        { bankReferenceNumber: ["Nomor referensi bank sudah pernah dicatat."] },
      );
    }
    if (
      combined.includes("matched_receipt_id") ||
      combined.includes("cash_receipts_statement_id_key")
    ) {
      return conflictError(
        "Penerimaan kas tersebut sudah pernah direkonsiliasi.",
        "RECEIPT_ALREADY_RECONCILED",
      );
    }
    if (combined.includes("reference_no") || combined.includes("statement_ref")) {
      return conflictError(
        "Nomor referensi mutasi rekening koran sudah pernah direkonsiliasi.",
        "DUPLICATE_STATEMENT_REF",
        { statementEntries: ["Terdapat statementRef yang sudah pernah dicatat."] },
      );
    }
    if (combined.includes("reconciliation_number")) {
      return conflictError(
        "Nomor dokumen rekonsiliasi sudah terdaftar.",
        "DUPLICATE_RECONCILIATION_NUMBER",
      );
    }
    if (combined.includes("review_number")) {
      return conflictError(
        "Nomor tinjauan umur piutang sudah terdaftar.",
        "DUPLICATE_REVIEW_NUMBER",
      );
    }
    return conflictError(
      "Data dengan identitas unik tersebut sudah terdaftar.",
      "DUPLICATE_RESOURCE",
    );
  }

  // 23503: foreign_key_violation
  if (pgCode === "23503") {
    return unprocessableError(
      "Referensi data terkait tidak ditemukan atau masih terikat transaksi lain.",
      "FOREIGN_KEY_VIOLATION",
    );
  }

  // 23514: check_violation
  if (pgCode === "23514") {
    if (combined.includes("_sod")) {
      return sodViolationError();
    }
    return unprocessableError(
      "Nilai data melanggar batasan integritas bisnis.",
      "CHECK_CONSTRAINT_VIOLATION",
    );
  }

  // P0001: RAISE EXCEPTION dari trigger bisnis di 010_revenue_tables.sql
  if (pgCode === "P0001") {
    if (combined.includes("separation of duties")) {
      return sodViolationError(rawMessage);
    }
    return unprocessableError(
      rawMessage || "Operasi ditolak oleh invariant bisnis database.",
      "BUSINESS_RULE_VIOLATION",
    );
  }

  // 22P02: invalid_text_representation (mis. enum/bigint/uuid invalid)
  if (pgCode === "22P02") {
    return unprocessableError(
      "Format representasi data tidak valid.",
      "INVALID_DATA_REPRESENTATION",
    );
  }

  return new RevenueError({
    status: 500,
    code: "DATABASE_ERROR",
    message: "Terjadi kesalahan saat memproses data di server.",
  });
}
