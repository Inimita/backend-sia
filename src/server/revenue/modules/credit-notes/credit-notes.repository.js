import { getSupabaseAdmin } from "../../infra/supabase-admin.js";
import { mapDatabaseError } from "../../lib/errors.js";

function isMissingRpcFunctionError(error) {
  if (!error) return false;
  const code = String(error.code ?? "");
  const msg = String(error.message ?? "").toLowerCase();
  return (
    code === "PGRST202" ||
    msg.includes("could not find the function") ||
    msg.includes("rev_issue_credit_note_tx")
  );
}

export async function findInvoiceAndReturnContext(invoiceId) {
  const supabase = getSupabaseAdmin();

  const [invRes, detailsRes, existingCnRes, existingRetRes] = await Promise.all([
    supabase
      .from("invoices")
      .select("*, sales_orders(so_id, customer_id)")
      .eq("invoice_id", Number(invoiceId))
      .maybeSingle(),
    supabase
      .from("invoice_details")
      .select("invoice_detail_id, product_id, quantity, unit_price, line_total")
      .eq("invoice_id", Number(invoiceId)),
    supabase
      .from("credit_notes")
      .select("cn_id, cn_number, return_id, cn_amount, cn_date")
      .eq("invoice_id", Number(invoiceId)),
    supabase
      .from("sales_returns")
      .select("return_id, return_number, return_status, sales_return_details(product_id, quantity)")
      .eq("invoice_id", Number(invoiceId))
      .neq("return_status", "REJECTED"),
  ]);

  if (invRes.error) throw mapDatabaseError(invRes.error);
  if (detailsRes.error) throw mapDatabaseError(detailsRes.error);
  if (existingCnRes.error) throw mapDatabaseError(existingCnRes.error);
  if (existingRetRes.error) throw mapDatabaseError(existingRetRes.error);

  return {
    invoiceRow: invRes.data ?? null,
    invoiceDetails: detailsRes.data ?? [],
    existingCreditNotes: existingCnRes.data ?? [],
    existingReturns: existingRetRes.data ?? [],
  };
}

export async function findSalesReturnById(returnId) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("sales_returns")
    .select("*, sales_return_details(*), credit_notes(cn_id, cn_number, cn_amount)")
    .eq("return_id", Number(returnId))
    .maybeSingle();

  if (error) throw mapDatabaseError(error);
  return data ?? null;
}

export async function insertSalesReturnTx({
  returnNumber,
  soId,
  invoiceId,
  doId,
  returnDate,
  returnReason,
  checkedBy,
  items,
}) {
  const supabase = getSupabaseAdmin();

  const { data: createdRet, error: retErr } = await supabase
    .from("sales_returns")
    .insert({
      return_number: returnNumber,
      so_id: Number(soId),
      invoice_id: Number(invoiceId),
      do_id: Number(doId),
      return_date: returnDate,
      return_reason: returnReason,
      return_status: "APPROVED",
      checked_by: checkedBy,
    })
    .select("*")
    .single();

  if (retErr) throw mapDatabaseError(retErr);

  const detailRows = items.map((it) => ({
    return_id: createdRet.return_id,
    product_id: it.productId,
    quantity: it.quantity,
    batch_no: it.batchNo ?? null,
    item_classification: it.itemClassification,
  }));

  const { data: details, error: detErr } = await supabase
    .from("sales_return_details")
    .insert(detailRows)
    .select("*");

  if (detErr) {
    await supabase.from("sales_returns").delete().eq("return_id", createdRet.return_id);
    throw mapDatabaseError(detErr);
  }

  return {
    ...createdRet,
    items: details ?? [],
  };
}

export async function issueCreditNoteAtomicTx(params) {
  const supabase = getSupabaseAdmin();
  const rpcRes = await supabase.rpc("rev_issue_credit_note_tx", {
    p_return_id: Number(params.returnId),
    p_invoice_id: Number(params.invoiceId),
    p_cn_number: params.cnNumber,
    p_cn_date: params.cnDate,
    p_cn_amount: params.cnAmountNumeric,
    p_issued_by: params.issuedBy,
    p_id_tarif: Number(params.idTarif),
    p_dpp_komersial_retur: params.dppKomersialReturNumeric,
    p_dpp_nilai_lain_retur: params.dppNilaiLainReturNumeric,
    p_ppn_retur: params.ppnReturNumeric,
    p_alasan: params.alasan ?? null,
  });

  if (!rpcRes.error) {
    return rpcRes.data;
  }

  if (!isMissingRpcFunctionError(rpcRes.error)) {
    throw mapDatabaseError(rpcRes.error);
  }

  // Fallback jika migration 019 belum dijalankan: insert credit_notes + recordPPNKeluaranRetur dengan kompensasi rollback
  const { data: createdCn, error: cnErr } = await supabase
    .from("credit_notes")
    .insert({
      cn_number: params.cnNumber,
      return_id: Number(params.returnId),
      invoice_id: Number(params.invoiceId),
      cn_date: params.cnDate,
      cn_amount: params.cnAmountNumeric,
      issued_by: params.issuedBy,
    })
    .select("*")
    .single();

  if (cnErr) throw mapDatabaseError(cnErr);

  try {
    const { recordPPNKeluaranRetur } = await import(
      "@/modules/perpajakan/ppn/ppn.service"
    );
    const taxAdj = await recordPPNKeluaranRetur({
      invoiceId: Number(params.invoiceId),
      creditNoteId: Number(createdCn.cn_id),
      dppKomersialRetur: Number(params.dppKomersialReturNumeric),
      tanggalRetur: params.cnDate,
      alasan: params.alasan || params.cnNumber,
    });

    await supabase
      .from("sales_returns")
      .update({ return_status: "COMPLETED" })
      .eq("return_id", Number(params.returnId));

    return {
      cn_id: createdCn.cn_id,
      cn_number: createdCn.cn_number,
      return_id: createdCn.return_id,
      invoice_id: createdCn.invoice_id,
      cn_amount: createdCn.cn_amount,
      id_perhitungan_pajak: taxAdj?.id_perhitungan ?? null,
    };
  } catch (err) {
    await supabase.from("credit_notes").delete().eq("cn_id", createdCn.cn_id);
    throw err;
  }
}

export async function listCreditNotesRepo(filters = {}) {
  const supabase = getSupabaseAdmin();
  let query = supabase
    .from("credit_notes")
    .select("*, sales_returns(return_number, return_reason, return_status), invoices(invoice_number)")
    .order("cn_id", { ascending: false });

  if (filters.invoiceId) {
    query = query.eq("invoice_id", Number(filters.invoiceId));
  }

  const { data, error } = await query;
  if (error) throw mapDatabaseError(error);
  return data ?? [];
}

export async function listSalesReturnsRepo(filters = {}) {
  const supabase = getSupabaseAdmin();
  let query = supabase
    .from("sales_returns")
    .select("*, sales_return_details(*), credit_notes(cn_id, cn_number, cn_amount)")
    .order("return_id", { ascending: false });

  if (filters.invoiceId) {
    query = query.eq("invoice_id", Number(filters.invoiceId));
  }

  const { data, error } = await query;
  if (error) throw mapDatabaseError(error);
  return data ?? [];
}
