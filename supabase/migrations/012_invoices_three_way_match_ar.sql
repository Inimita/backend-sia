-- ============================================================================
-- MIGRASI 012: MODUL BILLING / INVOICING, 3-WAY MATCHING, MULTI-DO LINK, & AR
-- Bersifat aditif & non-destruktif terhadap 010 & 011.
-- Tidak menyentuh tabel inti milik tim lain (users, mitra_bisnis, transaksi, tasks).
-- ============================================================================

-- 1. Kolom metadata tambahan pada public.invoices
ALTER TABLE public.invoices
    ADD COLUMN IF NOT EXISTS so_id BIGINT REFERENCES public.sales_orders(so_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD COLUMN IF NOT EXISTS tax_rate_bps INTEGER NOT NULL DEFAULT 1100 CHECK (tax_rate_bps >= 0 AND tax_rate_bps <= 10000),
    ADD COLUMN IF NOT EXISTS issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    ADD COLUMN IF NOT EXISTS notes TEXT,
    ADD COLUMN IF NOT EXISTS core_sync_status TEXT NOT NULL DEFAULT 'DRY_RUN',
    ADD COLUMN IF NOT EXISTS core_sync_meta JSONB;

CREATE INDEX IF NOT EXISTS idx_invoices_so_id
    ON public.invoices(so_id);

CREATE INDEX IF NOT EXISTS idx_invoices_status_due_date
    ON public.invoices(invoice_status, due_date);

-- 2. Tabel relasi Invoice <-> Multi Delivery Orders (mendukung gabungan beberapa Signed DO milik 1 SO)
CREATE TABLE IF NOT EXISTS public.invoice_delivery_orders (
    invoice_do_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    invoice_id     BIGINT NOT NULL REFERENCES public.invoices(invoice_id) ON DELETE CASCADE ON UPDATE CASCADE,
    do_id          BIGINT NOT NULL REFERENCES public.delivery_orders(do_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (invoice_id, do_id)
);

CREATE INDEX IF NOT EXISTS idx_invoice_delivery_orders_do_id
    ON public.invoice_delivery_orders(do_id);

-- 3. Trigger pengaman: Setiap DO pada invoice_delivery_orders wajib SIGNED & satu SO dengan Invoice
CREATE OR REPLACE FUNCTION public.validate_invoice_delivery_order_link()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
    v_do RECORD;
    v_inv RECORD;
    v_primary_do_so BIGINT;
BEGIN
    SELECT so_id, delivery_status, signed_by_name, signed_do_file, signed_do_date
    INTO v_do
    FROM public.delivery_orders
    WHERE do_id = NEW.do_id;

    IF NOT FOUND OR v_do.delivery_status <> 'SIGNED'
       OR v_do.signed_by_name IS NULL OR v_do.signed_do_file IS NULL OR v_do.signed_do_date IS NULL THEN
        RAISE EXCEPTION 'DO_NOT_SIGNED: Delivery Order % belum berstatus SIGNED dengan bukti lengkap.', NEW.do_id
            USING ERRCODE = 'P0003';
    END IF;

    SELECT so_id, do_id INTO v_inv FROM public.invoices WHERE invoice_id = NEW.invoice_id;
    IF v_inv.so_id IS NOT NULL AND v_inv.so_id <> v_do.so_id THEN
        RAISE EXCEPTION 'DO_SO_MISMATCH: Delivery Order % bukan milik Sales Order %.', NEW.do_id, v_inv.so_id
            USING ERRCODE = 'P0004';
    END IF;

    SELECT so_id INTO v_primary_do_so FROM public.delivery_orders WHERE do_id = v_inv.do_id;
    IF v_primary_do_so IS NOT NULL AND v_primary_do_so <> v_do.so_id THEN
        RAISE EXCEPTION 'DO_SO_MISMATCH: Delivery Order % berbeda Sales Order dengan DO utama %.', NEW.do_id, v_inv.do_id
            USING ERRCODE = 'P0004';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_invoice_do_link ON public.invoice_delivery_orders;
CREATE TRIGGER trg_validate_invoice_do_link
    BEFORE INSERT OR UPDATE ON public.invoice_delivery_orders
    FOR EACH ROW EXECUTE FUNCTION public.validate_invoice_delivery_order_link();

-- 4. Fungsi Transaksi Atomik: Penerbitan Faktur + Multi-DO Lock + Detail Item + Buku Pembantu Piutang (AR)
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
    p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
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

    -- Kunci Sales Order & Customer untuk konsistensi paralel eksposur dan buku besar pembantu AR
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

    -- Kunci dan validasi seluruh Delivery Order dalam urutan deterministik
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

        -- Cek apakah DO sudah pernah ditagih di faktur aktif (baik sebagai do_id utama maupun via invoice_delivery_orders)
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

    -- Insert header Invoice berstatus ISSUED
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
        ppn,
        total_amount,
        tax_rate_bps,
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
        p_ppn,
        p_total_amount,
        p_tax_rate_bps,
        p_efaktur_number,
        p_notes,
        'ISSUED',
        p_actor_id
    )
    RETURNING invoice_id INTO v_invoice_id;

    -- Insert tautan seluruh DO ke invoice_delivery_orders
    FOREACH v_target_do_id IN ARRAY p_do_ids
    LOOP
        INSERT INTO public.invoice_delivery_orders (invoice_id, do_id)
        VALUES (v_invoice_id, v_target_do_id)
        ON CONFLICT (invoice_id, do_id) DO NOTHING;
    END LOOP;

    -- Insert detail item faktur (tanpa line_total karena GENERATED ALWAYS)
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

    -- Catat saldo Piutang Usaha (Accounts Receivable) ke public.ar_ledgers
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
