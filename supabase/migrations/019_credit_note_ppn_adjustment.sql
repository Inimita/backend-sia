BEGIN;

-- RPC atomik penerbitan Credit Note + penyelesaian Sales Return + AR Ledger + koreksi PPN Keluaran
CREATE OR REPLACE FUNCTION public.rev_issue_credit_note_tx(
    p_return_id BIGINT,
    p_invoice_id BIGINT,
    p_cn_number TEXT,
    p_cn_date DATE,
    p_cn_amount NUMERIC(18, 2),
    p_issued_by UUID,
    p_id_tarif INTEGER,
    p_dpp_komersial_retur NUMERIC(18, 2),
    p_dpp_nilai_lain_retur NUMERIC(18, 2),
    p_ppn_retur NUMERIC(18, 2),
    p_alasan TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_inv RECORD;
    v_ret RECORD;
    v_existing_cn RECORD;
    v_customer_id BIGINT;
    v_prior_credited NUMERIC(18, 2) := 0;
    v_prev_ar_balance NUMERIC(18, 2) := 0;
    v_new_ar_balance NUMERIC(18, 2) := 0;
    v_cn_id BIGINT;
    v_ar_ledger_id BIGINT;
    v_tax_id INTEGER;
BEGIN
    IF p_cn_amount IS NULL OR p_cn_amount <= 0 THEN
        RAISE EXCEPTION 'INVALID_CN_AMOUNT: Nominal Credit Note harus lebih dari 0.' USING ERRCODE = 'P0004';
    END IF;

    -- Kunci invoice & serialisasi koreksi pada invoice yang sama
    PERFORM pg_advisory_xact_lock(1, hashtext('cn_invoice_' || p_invoice_id::TEXT));

    SELECT i.*, so.customer_id AS so_customer_id
    INTO v_inv
    FROM public.invoices i
    LEFT JOIN public.sales_orders so ON so.so_id = i.so_id
    WHERE i.invoice_id = p_invoice_id
    FOR UPDATE OF i;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'INVOICE_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    IF v_inv.invoice_status IN ('DRAFT', 'CANCELLED', 'WRITTEN_OFF') THEN
        RAISE EXCEPTION 'INVALID_INVOICE_STATUS: Invoice berstatus % tidak dapat diterbitkan Credit Note.', v_inv.invoice_status
            USING ERRCODE = 'P0005';
    END IF;

    SELECT *
    INTO v_ret
    FROM public.sales_returns
    WHERE return_id = p_return_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SALES_RETURN_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    IF v_ret.invoice_id <> p_invoice_id THEN
        RAISE EXCEPTION 'RETURN_INVOICE_MISMATCH: Sales Return % bukan milik Invoice %.', p_return_id, p_invoice_id
            USING ERRCODE = 'P0004';
    END IF;

    IF v_ret.return_status = 'REJECTED' THEN
        RAISE EXCEPTION 'SALES_RETURN_REJECTED: Sales Return yang ditolak tidak dapat diterbitkan Credit Note.'
            USING ERRCODE = 'P0005';
    END IF;

    -- Idempotency / pencegahan Credit Note ganda pada return_id yang sama
    SELECT cn_id, cn_number, cn_amount
    INTO v_existing_cn
    FROM public.credit_notes
    WHERE return_id = p_return_id
    LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION 'CREDIT_NOTE_ALREADY_EXISTS: Credit Note % sudah diterbitkan untuk Sales Return %.', v_existing_cn.cn_number, p_return_id
            USING ERRCODE = 'P0005';
    END IF;

    -- Validasi agar total credit note tidak melebihi total tagihan invoice asal
    SELECT COALESCE(SUM(cn_amount), 0)
    INTO v_prior_credited
    FROM public.credit_notes
    WHERE invoice_id = p_invoice_id;

    IF (v_prior_credited + p_cn_amount) > v_inv.total_amount THEN
        RAISE EXCEPTION 'CREDIT_NOTE_EXCEEDS_INVOICE: Akumulasi Credit Note (%) melebihi total invoice (%).',
            (v_prior_credited + p_cn_amount), v_inv.total_amount
            USING ERRCODE = 'P0004';
    END IF;

    -- 1. Terbitkan Credit Note
    INSERT INTO public.credit_notes (
        cn_number,
        return_id,
        invoice_id,
        cn_date,
        cn_amount,
        issued_by
    )
    VALUES (
        p_cn_number,
        p_return_id,
        p_invoice_id,
        COALESCE(p_cn_date, CURRENT_DATE),
        p_cn_amount,
        p_issued_by
    )
    RETURNING cn_id INTO v_cn_id;

    -- 2. Tandai Sales Return selesai
    UPDATE public.sales_returns
    SET
        return_status = 'COMPLETED',
        authorized_by = CASE WHEN checked_by <> p_issued_by THEN p_issued_by ELSE authorized_by END,
        updated_at = now()
    WHERE return_id = p_return_id;

    -- 3. Catat pengurangan piutang pada AR Ledger
    v_customer_id := v_inv.so_customer_id;
    IF v_customer_id IS NOT NULL THEN
        SELECT COALESCE(SUM(debit - credit), 0)
        INTO v_prev_ar_balance
        FROM public.ar_ledgers
        WHERE customer_id = v_customer_id;

        v_new_ar_balance := v_prev_ar_balance - p_cn_amount;

        INSERT INTO public.ar_ledgers (
            customer_id,
            invoice_id,
            transaction_type,
            transaction_date,
            debit,
            credit,
            balance
        )
        VALUES (
            v_customer_id,
            p_invoice_id,
            'CREDIT_NOTE',
            COALESCE(p_cn_date, CURRENT_DATE),
            0,
            p_cn_amount,
            v_new_ar_balance
        )
        RETURNING ar_ledger_id INTO v_ar_ledger_id;
    END IF;

    -- 4. Catat baris koreksi PPN Keluaran negatif (Adjustment) secara atomik
    INSERT INTO public.perhitungan_pajak (
        id_invoice,
        id_credit_note,
        id_jenis_pajak,
        id_tarif,
        dpp_komersial,
        dasar_pengenaan_pajak,
        jumlah_pajak,
        tanggal_perhitungan,
        status_perhitungan,
        keterangan
    )
    VALUES (
        p_invoice_id,
        v_cn_id,
        1,
        p_id_tarif,
        -ABS(p_dpp_komersial_retur),
        -ABS(p_dpp_nilai_lain_retur),
        -ABS(p_ppn_retur),
        COALESCE(p_cn_date, CURRENT_DATE),
        'Adjustment',
        'Retur/Credit Note ' || p_cn_number || COALESCE(': ' || NULLIF(BTRIM(p_alasan), ''), '')
    )
    RETURNING id_perhitungan INTO v_tax_id;

    RETURN jsonb_build_object(
        'cn_id', v_cn_id,
        'cn_number', p_cn_number,
        'return_id', p_return_id,
        'invoice_id', p_invoice_id,
        'cn_amount', p_cn_amount,
        'ar_ledger_id', v_ar_ledger_id,
        'id_perhitungan_pajak', v_tax_id
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rev_issue_credit_note_tx(
  BIGINT, BIGINT, TEXT, DATE, NUMERIC, UUID, INTEGER, NUMERIC, NUMERIC, NUMERIC, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rev_issue_credit_note_tx(
  BIGINT, BIGINT, TEXT, DATE, NUMERIC, UUID, INTEGER, NUMERIC, NUMERIC, NUMERIC, TEXT
) TO service_role;

COMMIT;
