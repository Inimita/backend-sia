BEGIN;

-- 1. Tambah kolom DPP Nilai Lain & referensi tarif PPN aktif pada public.invoices
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS dpp_nilai_lain NUMERIC NULL,
  ADD COLUMN IF NOT EXISTS id_tarif_ppn INT NULL REFERENCES public.tarif_pajak(id_tarif);

-- 2. Tambah relasi invoice, credit note, DPP komersial, dan keterangan audit pada public.perhitungan_pajak
ALTER TABLE public.perhitungan_pajak
  ADD COLUMN IF NOT EXISTS id_invoice BIGINT NULL REFERENCES public.invoices(invoice_id),
  ADD COLUMN IF NOT EXISTS id_credit_note BIGINT NULL REFERENCES public.credit_notes(cn_id),
  ADD COLUMN IF NOT EXISTS dpp_komersial NUMERIC NULL,
  ADD COLUMN IF NOT EXISTS keterangan TEXT NULL;

-- 3. Pencegahan duplikasi pencatatan PPN Keluaran aktif per invoice (berbasis relasi, bukan teks)
CREATE UNIQUE INDEX IF NOT EXISTS uq_perhitungan_pajak_invoice_aktif
  ON public.perhitungan_pajak (id_invoice, id_jenis_pajak)
  WHERE id_invoice IS NOT NULL AND status_perhitungan = 'Calculated';

-- 4. Pencegahan duplikasi penyesuaian pajak per credit note (retur)
CREATE UNIQUE INDEX IF NOT EXISTS uq_perhitungan_pajak_credit_note
  ON public.perhitungan_pajak (id_credit_note, id_jenis_pajak)
  WHERE id_credit_note IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_perhitungan_pajak_jenis_tanggal
  ON public.perhitungan_pajak (id_jenis_pajak, tanggal_perhitungan);

-- 5. Perbarui rev_create_invoice_tx agar menyimpan dpp_nilai_lain dan id_tarif_ppn secara persisten
DROP FUNCTION IF EXISTS public.rev_create_invoice_tx(
  BIGINT, BIGINT[], TEXT, DATE, DATE, TIMESTAMPTZ,
  NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC,
  INTEGER, TEXT, TEXT, UUID, JSONB
);

CREATE OR REPLACE FUNCTION public.rev_create_invoice_tx(
    p_so_id BIGINT,
    p_do_ids BIGINT[],
    p_invoice_number TEXT,
    p_invoice_date DATE,
    p_due_date DATE,
    p_issued_at TIMESTAMPTZ,
    p_subtotal NUMERIC(18, 2),
    p_discount_amount NUMERIC(18, 2),
    p_dpp NUMERIC(18, 2),
    p_ppn NUMERIC(18, 2),
    p_total_amount NUMERIC(18, 2),
    p_tax_rate_bps INTEGER,
    p_efaktur_number TEXT,
    p_notes TEXT,
    p_actor_id UUID,
    p_items JSONB,
    p_dpp_nilai_lain NUMERIC(18, 2) DEFAULT NULL,
    p_id_tarif_ppn INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_so RECORD;
    v_do RECORD;
    v_target_do_id BIGINT;
    v_existing_inv_no TEXT;
    v_invoice_id BIGINT;
    v_item JSONB;
    v_prev_ar_balance NUMERIC(18, 2) := 0;
    v_new_ar_balance NUMERIC(18, 2) := 0;
    v_ar_ledger_id BIGINT;
BEGIN
    IF p_do_ids IS NULL OR array_length(p_do_ids, 1) IS NULL OR array_length(p_do_ids, 1) = 0 THEN
        RAISE EXCEPTION 'EMPTY_DELIVERY_ORDERS' USING ERRCODE = 'P0004';
    END IF;

    SELECT so_id, customer_id, order_status
    INTO v_so
    FROM public.sales_orders
    WHERE so_id = p_so_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SALES_ORDER_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    PERFORM 1
    FROM public.customers
    WHERE customer_id = v_so.customer_id
    FOR UPDATE;

    FOR v_target_do_id IN
        SELECT DISTINCT unnest_id FROM unnest(p_do_ids) AS unnest_id ORDER BY unnest_id
    LOOP
        SELECT do_id, so_id, do_number, delivery_status, signed_by_name, signed_do_file, signed_do_date
        INTO v_do
        FROM public.delivery_orders
        WHERE do_id = v_target_do_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'DELIVERY_ORDER_NOT_FOUND: %', v_target_do_id USING ERRCODE = 'P0002';
        END IF;

        IF v_do.so_id <> p_so_id THEN
            RAISE EXCEPTION 'DO_SO_MISMATCH: DO % milik SO %, bukan SO %', v_do.do_number, v_do.so_id, p_so_id
                USING ERRCODE = 'P0004';
        END IF;

        IF v_do.delivery_status <> 'SIGNED'
           OR v_do.signed_by_name IS NULL
           OR v_do.signed_do_file IS NULL
           OR v_do.signed_do_date IS NULL THEN
            RAISE EXCEPTION 'DO_NOT_SIGNED: DO % berstatus %', v_do.do_number, v_do.delivery_status
                USING ERRCODE = 'P0003';
        END IF;

        SELECT i.invoice_number
        INTO v_existing_inv_no
        FROM public.invoices i
        LEFT JOIN public.invoice_delivery_orders ido ON ido.invoice_id = i.invoice_id
        WHERE i.invoice_status <> 'CANCELLED'
          AND (i.do_id = v_target_do_id OR ido.do_id = v_target_do_id)
        LIMIT 1;

        IF FOUND THEN
            RAISE EXCEPTION 'DO_ALREADY_INVOICED: DO % sudah ditagih pada faktur %', v_do.do_number, v_existing_inv_no
                USING ERRCODE = 'P0005';
        END IF;
    END LOOP;

    INSERT INTO public.invoices (
        invoice_number,
        do_id,
        so_id,
        invoice_date,
        due_date,
        issued_at,
        subtotal,
        discount_amount,
        dpp,
        dpp_nilai_lain,
        ppn,
        total_amount,
        tax_rate_bps,
        id_tarif_ppn,
        efaktur_number,
        notes,
        invoice_status,
        created_by
    )
    VALUES (
        p_invoice_number,
        p_do_ids[1],
        p_so_id,
        p_invoice_date,
        p_due_date,
        COALESCE(p_issued_at, now()),
        p_subtotal,
        p_discount_amount,
        p_dpp,
        COALESCE(p_dpp_nilai_lain, ROUND((p_dpp * 11.0) / 12.0, 2)),
        p_ppn,
        p_total_amount,
        p_tax_rate_bps,
        p_id_tarif_ppn,
        p_efaktur_number,
        p_notes,
        'ISSUED',
        p_actor_id
    )
    RETURNING invoice_id INTO v_invoice_id;

    FOREACH v_target_do_id IN ARRAY p_do_ids
    LOOP
        INSERT INTO public.invoice_delivery_orders (invoice_id, do_id)
        VALUES (v_invoice_id, v_target_do_id)
        ON CONFLICT (invoice_id, do_id) DO NOTHING;
    END LOOP;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        INSERT INTO public.invoice_details (
            invoice_id,
            product_id,
            quantity,
            unit_price
        )
        VALUES (
            v_invoice_id,
            (v_item->>'product_id')::BIGINT,
            (v_item->>'quantity')::INTEGER,
            (v_item->>'unit_price')::NUMERIC(18, 2)
        );
    END LOOP;

    SELECT COALESCE(SUM(debit - credit), 0)
    INTO v_prev_ar_balance
    FROM public.ar_ledgers
    WHERE customer_id = v_so.customer_id;

    v_new_ar_balance := v_prev_ar_balance + p_total_amount;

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
        v_so.customer_id,
        v_invoice_id,
        'INVOICE',
        p_invoice_date,
        p_total_amount,
        0,
        v_new_ar_balance
    )
    RETURNING ar_ledger_id INTO v_ar_ledger_id;

    RETURN jsonb_build_object(
        'invoice_id', v_invoice_id,
        'ar_ledger_id', v_ar_ledger_id,
        'ar_balance', v_new_ar_balance
    );
END;
$$;

-- 6. RPC atomik sinkronisasi transaksi & perhitungan_pajak PPN Keluaran (anti-duplikasi & anti-partial)
CREATE OR REPLACE FUNCTION public.rev_sync_invoice_tax_tx(
    p_id_invoice BIGINT,
    p_id_jenis_pajak INTEGER,
    p_id_tarif INTEGER,
    p_tanggal DATE,
    p_deskripsi TEXT,
    p_nilai_transaksi NUMERIC(18, 2),
    p_dpp_komersial NUMERIC(18, 2),
    p_dpp_nilai_lain NUMERIC(18, 2),
    p_jumlah_pajak NUMERIC(18, 2),
    p_keterangan TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_existing RECORD;
    v_trx_id INTEGER;
    v_tax_id INTEGER;
BEGIN
    PERFORM pg_advisory_xact_lock(p_id_jenis_pajak, hashtext(p_id_invoice::TEXT));

    SELECT id_perhitungan, id_transaksi, status_perhitungan
    INTO v_existing
    FROM public.perhitungan_pajak
    WHERE id_invoice = p_id_invoice
      AND id_jenis_pajak = p_id_jenis_pajak
      AND status_perhitungan = 'Calculated'
    LIMIT 1;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'status', 'ALREADY_SYNCED',
            'id_perhitungan', v_existing.id_perhitungan,
            'id_transaksi', v_existing.id_transaksi
        );
    END IF;

    INSERT INTO public.transaksi (
        siklus,
        jenis_transaksi,
        tanggal_transaksi,
        deskripsi,
        nilai_transaksi,
        status_transaksi
    )
    VALUES (
        'pendapatan',
        'CUSTOMER_INVOICE',
        p_tanggal,
        p_deskripsi,
        p_nilai_transaksi,
        'Posted'
    )
    RETURNING id_transaksi INTO v_trx_id;

    INSERT INTO public.perhitungan_pajak (
        id_transaksi,
        id_invoice,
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
        v_trx_id,
        p_id_invoice,
        p_id_jenis_pajak,
        p_id_tarif,
        p_dpp_komersial,
        p_dpp_nilai_lain,
        p_jumlah_pajak,
        p_tanggal,
        'Calculated',
        p_keterangan
    )
    RETURNING id_perhitungan INTO v_tax_id;

    RETURN jsonb_build_object(
        'status', 'SYNCED',
        'id_perhitungan', v_tax_id,
        'id_transaksi', v_trx_id
    );
END;
$$;

-- 7. RPC atomik pembatalan invoice: update status, balik AR ledger, dan tandai perhitungan_pajak Cancelled
CREATE OR REPLACE FUNCTION public.rev_cancel_invoice_tx(
    p_invoice_id BIGINT,
    p_alasan TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_inv RECORD;
    v_customer_id BIGINT;
    v_paid_count INTEGER := 0;
    v_prev_ar_balance NUMERIC(18, 2) := 0;
    v_new_ar_balance NUMERIC(18, 2) := 0;
    v_ar_ledger_id BIGINT;
    v_cancelled_tax_count INTEGER := 0;
BEGIN
    SELECT i.*, so.customer_id AS so_customer_id
    INTO v_inv
    FROM public.invoices i
    LEFT JOIN public.sales_orders so ON so.so_id = i.so_id
    WHERE i.invoice_id = p_invoice_id
    FOR UPDATE OF i;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'INVOICE_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    IF v_inv.invoice_status = 'CANCELLED' THEN
        RAISE EXCEPTION 'INVOICE_ALREADY_CANCELLED' USING ERRCODE = 'P0005';
    END IF;

    SELECT COUNT(*)
    INTO v_paid_count
    FROM public.receipt_allocations
    WHERE invoice_id = p_invoice_id;

    IF v_inv.invoice_status IN ('PAID', 'PARTIALLY_PAID') OR v_paid_count > 0 THEN
        RAISE EXCEPTION 'INVOICE_HAS_PAYMENTS' USING ERRCODE = 'P0005';
    END IF;

    v_customer_id := v_inv.so_customer_id;

    UPDATE public.invoices
    SET
        invoice_status = 'CANCELLED',
        notes = COALESCE(NULLIF(BTRIM(p_alasan), ''), 'Pembatalan invoice'),
        updated_at = now()
    WHERE invoice_id = p_invoice_id;

    IF v_customer_id IS NOT NULL THEN
        SELECT COALESCE(SUM(debit - credit), 0)
        INTO v_prev_ar_balance
        FROM public.ar_ledgers
        WHERE customer_id = v_customer_id;

        v_new_ar_balance := v_prev_ar_balance - COALESCE(v_inv.total_amount, 0);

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
            'ADJUSTMENT',
            CURRENT_DATE,
            0,
            COALESCE(v_inv.total_amount, 0),
            v_new_ar_balance
        )
        RETURNING ar_ledger_id INTO v_ar_ledger_id;
    END IF;

    UPDATE public.perhitungan_pajak
    SET
        status_perhitungan = 'Cancelled',
        keterangan = 'Dibatalkan: ' || COALESCE(NULLIF(BTRIM(p_alasan), ''), 'Pembatalan invoice')
    WHERE id_invoice = p_invoice_id
      AND id_jenis_pajak = 1
      AND status_perhitungan = 'Calculated';

    GET DIAGNOSTICS v_cancelled_tax_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'invoice_id', p_invoice_id,
        'ar_ledger_id', v_ar_ledger_id,
        'cancelled_tax_count', v_cancelled_tax_count
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rev_create_invoice_tx(
  BIGINT, BIGINT[], TEXT, DATE, DATE, TIMESTAMPTZ,
  NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC,
  INTEGER, TEXT, TEXT, UUID, JSONB, NUMERIC, INTEGER
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rev_create_invoice_tx(
  BIGINT, BIGINT[], TEXT, DATE, DATE, TIMESTAMPTZ,
  NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC,
  INTEGER, TEXT, TEXT, UUID, JSONB, NUMERIC, INTEGER
) TO service_role;

REVOKE ALL ON FUNCTION public.rev_sync_invoice_tax_tx(
  BIGINT, INTEGER, INTEGER, DATE, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rev_sync_invoice_tax_tx(
  BIGINT, INTEGER, INTEGER, DATE, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT
) TO service_role;

REVOKE ALL ON FUNCTION public.rev_cancel_invoice_tx(BIGINT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rev_cancel_invoice_tx(BIGINT, TEXT) TO service_role;

COMMIT;
