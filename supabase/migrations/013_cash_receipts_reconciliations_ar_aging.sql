-- ============================================================================
-- MIGRASI 013: PENERIMAAN KAS (CICILAN MULTI-INVOICE), REKONSILIASI BANK,
--              & TINJAUAN UMUR PIUTANG (AR AGING REVIEWS) — SESI 5
-- Bersifat aditif & non-destruktif terhadap 010, 011, & 012.
-- Tidak menyentuh tabel inti milik tim lain (users, mitra_bisnis, transaksi, tasks).
-- ============================================================================

-- 1. Kolom & indeks tambahan pada public.cash_receipts
ALTER TABLE public.cash_receipts
    ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    ADD COLUMN IF NOT EXISTS bank_account_ref TEXT,
    ADD COLUMN IF NOT EXISTS bank_reference_number TEXT,
    ADD COLUMN IF NOT EXISTS reconciliation_status TEXT NOT NULL DEFAULT 'UNRECONCILED'
        CHECK (reconciliation_status IN ('UNRECONCILED', 'RECONCILED')),
    ADD COLUMN IF NOT EXISTS reconciliation_id BIGINT REFERENCES public.reconciliations(reconciliation_id) ON DELETE SET NULL ON UPDATE CASCADE,
    ADD COLUMN IF NOT EXISTS notes TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_receipts_bank_ref_unique
    ON public.cash_receipts(bank_reference_number)
    WHERE bank_reference_number IS NOT NULL AND receipt_status <> 'CANCELLED';

CREATE INDEX IF NOT EXISTS idx_cash_receipts_recon_status_date
    ON public.cash_receipts(reconciliation_status, receipt_date);

-- 2. Perluasan public.reconciliations & pembuatan public.reconciliation_items
-- Lepas constraint UNIQUE (recon_type, period) bawaan 010 agar mendukung multi-rekening & multi-batch dalam satu bulan
ALTER TABLE public.reconciliations
    DROP CONSTRAINT IF EXISTS reconciliations_recon_type_period_key;

ALTER TABLE public.reconciliations
    ADD COLUMN IF NOT EXISTS reconciliation_number TEXT UNIQUE,
    ADD COLUMN IF NOT EXISTS bank_account_ref TEXT,
    ADD COLUMN IF NOT EXISTS period_start DATE,
    ADD COLUMN IF NOT EXISTS period_end DATE,
    ADD COLUMN IF NOT EXISTS total_matched_count INTEGER NOT NULL DEFAULT 0 CHECK (total_matched_count >= 0),
    ADD COLUMN IF NOT EXISTS total_discrepancy_count INTEGER NOT NULL DEFAULT 0 CHECK (total_discrepancy_count >= 0),
    ADD COLUMN IF NOT EXISTS total_variance NUMERIC(18, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS notes TEXT;

CREATE TABLE IF NOT EXISTS public.reconciliation_items (
    item_id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reconciliation_id   BIGINT NOT NULL REFERENCES public.reconciliations(reconciliation_id) ON DELETE CASCADE ON UPDATE CASCADE,
    statement_id        BIGINT REFERENCES public.bank_statements(statement_id) ON DELETE SET NULL ON UPDATE CASCADE,
    statement_ref       TEXT NOT NULL,
    transaction_date    DATE NOT NULL,
    description         TEXT,
    matched_receipt_id  BIGINT NOT NULL UNIQUE REFERENCES public.cash_receipts(receipt_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    system_amount       NUMERIC(18, 2) NOT NULL CHECK (system_amount > 0),
    statement_amount    NUMERIC(18, 2) NOT NULL CHECK (statement_amount >= 0),
    variance_amount     NUMERIC(18, 2) NOT NULL,
    line_status         TEXT NOT NULL CHECK (line_status IN ('MATCHED', 'DISCREPANCY')),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reconciliation_items_recon_id
    ON public.reconciliation_items(reconciliation_id);

-- 3. Tabel Snapshot & Persetujuan Tinjauan Umur Piutang (public.ar_aging_reviews)
CREATE TABLE IF NOT EXISTS public.ar_aging_reviews (
    review_id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    review_number        TEXT NOT NULL UNIQUE,
    as_of_date           DATE NOT NULL,
    customer_filter_id   BIGINT REFERENCES public.customers(customer_id) ON DELETE SET NULL ON UPDATE CASCADE,
    total_open_invoices  INTEGER NOT NULL DEFAULT 0 CHECK (total_open_invoices >= 0),
    bucket_current       NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (bucket_current >= 0),
    bucket_1_30          NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (bucket_1_30 >= 0),
    bucket_31_60         NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (bucket_31_60 >= 0),
    bucket_61_90         NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (bucket_61_90 >= 0),
    bucket_over_90       NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (bucket_over_90 >= 0),
    total_outstanding    NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (total_outstanding >= 0),
    snapshot_payload     JSONB NOT NULL,
    review_status        TEXT NOT NULL DEFAULT 'PENDING_APPROVAL'
        CHECK (review_status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED')),
    notes                TEXT,
    created_by           UUID NOT NULL,
    reviewed_by          UUID,
    reviewed_at          TIMESTAMPTZ,
    approval_notes       TEXT,
    version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_ar_aging_review_sod CHECK (reviewed_by IS NULL OR reviewed_by <> created_by)
);

CREATE INDEX IF NOT EXISTS idx_ar_aging_reviews_status_date
    ON public.ar_aging_reviews(review_status, as_of_date DESC);

DROP TRIGGER IF EXISTS trg_ar_aging_reviews_updated_at ON public.ar_aging_reviews;
CREATE TRIGGER trg_ar_aging_reviews_updated_at
    BEFORE UPDATE ON public.ar_aging_reviews
    FOR EACH ROW EXECUTE FUNCTION public.rev_touch_updated_at();

-- 4. Fungsi Transaksi Atomik: Penerimaan Kas (Cicilan / Multi-Invoice) + Alokasi + Update Invoice + AR Ledger
CREATE OR REPLACE FUNCTION public.rev_create_cash_receipt_tx(
    p_customer_id BIGINT,
    p_receipt_number TEXT,
    p_receipt_date DATE,
    p_received_at TIMESTAMPTZ,
    p_payment_method public.payment_method_enum,
    p_bank_account_ref TEXT,
    p_bank_reference_number TEXT,
    p_total_amount NUMERIC(18, 2),
    p_notes TEXT,
    p_actor_id UUID,
    p_allocations JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_alloc JSONB;
    v_sum_alloc NUMERIC(18, 2) := 0;
    v_inv RECORD;
    v_target_inv_id BIGINT;
    v_alloc_amount NUMERIC(18, 2);
    v_prior_paid NUMERIC(18, 2);
    v_prior_credited NUMERIC(18, 2);
    v_remaining NUMERIC(18, 2);
    v_new_remaining NUMERIC(18, 2);
    v_next_inv_status public.invoice_status_enum;
    v_receipt_id BIGINT;
    v_running_ar NUMERIC(18, 2) := 0;
BEGIN
    PERFORM 1
    FROM public.customers
    WHERE customer_id = p_customer_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'CUSTOMER_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    IF p_bank_reference_number IS NOT NULL THEN
        PERFORM 1
        FROM public.cash_receipts
        WHERE bank_reference_number = p_bank_reference_number
          AND receipt_status <> 'CANCELLED'
        LIMIT 1;

        IF FOUND THEN
            RAISE EXCEPTION 'DUPLICATE_BANK_REFERENCE: %', p_bank_reference_number USING ERRCODE = 'P0006';
        END IF;
    END IF;

    -- Validasi total alokasi === p_total_amount > 0
    FOR v_alloc IN SELECT * FROM jsonb_array_elements(p_allocations)
    LOOP
        v_alloc_amount := (v_alloc->>'amount')::NUMERIC(18, 2);
        IF v_alloc_amount <= 0 THEN
            RAISE EXCEPTION 'INVALID_ALLOCATION_SUM: nominal alokasi harus > 0' USING ERRCODE = 'P0004';
        END IF;
        v_sum_alloc := v_sum_alloc + v_alloc_amount;
    END LOOP;

    IF p_total_amount <= 0 OR v_sum_alloc <> p_total_amount THEN
        RAISE EXCEPTION 'INVALID_ALLOCATION_SUM: total alokasi (%) <> totalAmount (%)', v_sum_alloc, p_total_amount
            USING ERRCODE = 'P0004';
    END IF;

    -- Kunci seluruh Invoice terkait secara deterministik & validasi kepemilikan/status/sisa saldo
    FOR v_alloc IN
        SELECT elem
        FROM jsonb_array_elements(p_allocations) AS elem
        ORDER BY (elem->>'invoice_id')::BIGINT
    LOOP
        v_target_inv_id := (v_alloc->>'invoice_id')::BIGINT;
        v_alloc_amount := (v_alloc->>'amount')::NUMERIC(18, 2);

        SELECT i.invoice_id, i.invoice_number, i.total_amount, i.invoice_status, so.customer_id
        INTO v_inv
        FROM public.invoices i
        JOIN public.delivery_orders d ON d.do_id = i.do_id
        JOIN public.sales_orders so ON so.so_id = d.so_id
        WHERE i.invoice_id = v_target_inv_id
        FOR UPDATE OF i;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'INVOICE_NOT_FOUND: %', v_target_inv_id USING ERRCODE = 'P0002';
        END IF;

        IF v_inv.customer_id <> p_customer_id THEN
            RAISE EXCEPTION 'INVOICE_CUSTOMER_MISMATCH: Invoice % bukan milik customer %', v_inv.invoice_number, p_customer_id
                USING ERRCODE = 'P0007';
        END IF;

        IF v_inv.invoice_status NOT IN ('ISSUED', 'PARTIALLY_PAID', 'OVERDUE') THEN
            RAISE EXCEPTION 'INVALID_INVOICE_STATUS: Invoice % berstatus %', v_inv.invoice_number, v_inv.invoice_status
                USING ERRCODE = 'P0003';
        END IF;

        SELECT COALESCE(SUM(ra.applied_amount), 0)
        INTO v_prior_paid
        FROM public.receipt_allocations ra
        JOIN public.cash_receipts cr ON cr.receipt_id = ra.receipt_id
        WHERE ra.invoice_id = v_target_inv_id
          AND cr.receipt_status = 'VALIDATED';

        SELECT COALESCE(SUM(cn.cn_amount), 0)
        INTO v_prior_credited
        FROM public.credit_notes cn
        WHERE cn.invoice_id = v_target_inv_id;

        v_remaining := v_inv.total_amount - v_prior_paid - v_prior_credited;
        IF v_alloc_amount > v_remaining THEN
            RAISE EXCEPTION 'OVERPAYMENT_NOT_ALLOWED: alokasi (%) melebihi sisa tagihan (%) pada Invoice %',
                v_alloc_amount, v_remaining, v_inv.invoice_number
                USING ERRCODE = 'P0008';
        END IF;
    END LOOP;

    -- Insert header Cash Receipt berstatus VALIDATED (validated_by = NULL -> aman terhadap chk_receipt_sod)
    INSERT INTO public.cash_receipts (
        receipt_number,
        customer_id,
        receipt_date,
        received_at,
        amount_received,
        payment_method,
        bank_account_ref,
        bank_reference_number,
        proof_reference,
        receipt_status,
        reconciliation_status,
        notes,
        input_by
    )
    VALUES (
        p_receipt_number,
        p_customer_id,
        p_receipt_date,
        COALESCE(p_received_at, now()),
        p_total_amount,
        p_payment_method,
        p_bank_account_ref,
        p_bank_reference_number,
        COALESCE(p_bank_reference_number, p_bank_account_ref),
        'VALIDATED',
        'UNRECONCILED',
        p_notes,
        p_actor_id
    )
    RETURNING receipt_id INTO v_receipt_id;

    SELECT COALESCE(SUM(debit - credit), 0)
    INTO v_running_ar
    FROM public.ar_ledgers
    WHERE customer_id = p_customer_id;

    -- Insert receipt_allocations, update status Invoice, & catat buku besar pembantu AR (PAYMENT)
    FOR v_alloc IN
        SELECT elem
        FROM jsonb_array_elements(p_allocations) AS elem
        ORDER BY (elem->>'invoice_id')::BIGINT
    LOOP
        v_target_inv_id := (v_alloc->>'invoice_id')::BIGINT;
        v_alloc_amount := (v_alloc->>'amount')::NUMERIC(18, 2);

        SELECT total_amount
        INTO v_inv
        FROM public.invoices
        WHERE invoice_id = v_target_inv_id;

        SELECT COALESCE(SUM(ra.applied_amount), 0)
        INTO v_prior_paid
        FROM public.receipt_allocations ra
        JOIN public.cash_receipts cr ON cr.receipt_id = ra.receipt_id
        WHERE ra.invoice_id = v_target_inv_id
          AND cr.receipt_status = 'VALIDATED';

        SELECT COALESCE(SUM(cn.cn_amount), 0)
        INTO v_prior_credited
        FROM public.credit_notes cn
        WHERE cn.invoice_id = v_target_inv_id;

        INSERT INTO public.receipt_allocations (
            receipt_id,
            invoice_id,
            applied_amount
        )
        VALUES (
            v_receipt_id,
            v_target_inv_id,
            v_alloc_amount
        );

        v_new_remaining := v_inv.total_amount - (v_prior_paid + v_alloc_amount) - v_prior_credited;
        IF v_new_remaining <= 0 THEN
            v_next_inv_status := 'PAID';
        ELSE
            v_next_inv_status := 'PARTIALLY_PAID';
        END IF;

        UPDATE public.invoices
        SET invoice_status = v_next_inv_status,
            version = version + 1
        WHERE invoice_id = v_target_inv_id;

        v_running_ar := v_running_ar - v_alloc_amount;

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
            p_customer_id,
            v_target_inv_id,
            'PAYMENT',
            p_receipt_date,
            0,
            v_alloc_amount,
            v_running_ar
        );
    END LOOP;

    RETURN jsonb_build_object('receipt_id', v_receipt_id);
END;
$$;

-- 5. Fungsi Transaksi Atomik: Rekonsiliasi Mutasi Bank + Deteksi Variance + Kunci Cash Receipt
CREATE OR REPLACE FUNCTION public.rev_create_bank_reconciliation_tx(
    p_reconciliation_number TEXT,
    p_bank_account_ref TEXT,
    p_period TEXT,
    p_period_start DATE,
    p_period_end DATE,
    p_total_system_amount NUMERIC(18, 2),
    p_total_bank_amount NUMERIC(18, 2),
    p_total_variance NUMERIC(18, 2),
    p_total_matched_count INTEGER,
    p_total_discrepancy_count INTEGER,
    p_notes TEXT,
    p_actor_id UUID,
    p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_item JSONB;
    v_receipt RECORD;
    v_target_receipt_id BIGINT;
    v_recon_id BIGINT;
    v_statement_id BIGINT;
    v_stmt_amount NUMERIC(18, 2);
    v_line_status TEXT;
    v_match_enum public.match_status_enum;
BEGIN
    -- Kunci seluruh Cash Receipt yang dicocokkan dalam urutan deterministik
    FOR v_item IN
        SELECT elem
        FROM jsonb_array_elements(p_items) AS elem
        ORDER BY (elem->>'matched_receipt_id')::BIGINT
    LOOP
        v_target_receipt_id := (v_item->>'matched_receipt_id')::BIGINT;

        SELECT receipt_id, receipt_number, receipt_status, reconciliation_status, reconciliation_id, statement_id
        INTO v_receipt
        FROM public.cash_receipts
        WHERE receipt_id = v_target_receipt_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'CASH_RECEIPT_NOT_FOUND: %', v_target_receipt_id USING ERRCODE = 'P0002';
        END IF;

        IF v_receipt.receipt_status = 'CANCELLED' OR v_receipt.receipt_status = 'REJECTED' THEN
            RAISE EXCEPTION 'INVALID_RECEIPT_STATUS: %', v_receipt.receipt_number USING ERRCODE = 'P0003';
        END IF;

        IF v_receipt.reconciliation_status = 'RECONCILED'
           OR v_receipt.reconciliation_id IS NOT NULL
           OR v_receipt.statement_id IS NOT NULL
           OR EXISTS (
               SELECT 1 FROM public.reconciliation_items ri WHERE ri.matched_receipt_id = v_target_receipt_id
           ) THEN
            RAISE EXCEPTION 'RECEIPT_ALREADY_RECONCILED: %', v_receipt.receipt_number USING ERRCODE = 'P0005';
        END IF;
    END LOOP;

    -- Insert header Reconciliations
    INSERT INTO public.reconciliations (
        reconciliation_number,
        recon_type,
        bank_account_ref,
        period,
        period_start,
        period_end,
        book_balance,
        bank_balance,
        total_matched_count,
        total_discrepancy_count,
        total_variance,
        recon_status,
        notes,
        prepared_by
    )
    VALUES (
        p_reconciliation_number,
        'BANK',
        p_bank_account_ref,
        p_period,
        p_period_start,
        p_period_end,
        p_total_system_amount,
        p_total_bank_amount,
        p_total_matched_count,
        p_total_discrepancy_count,
        p_total_variance,
        'APPROVED',
        p_notes,
        p_actor_id
    )
    RETURNING reconciliation_id INTO v_recon_id;

    -- Insert setiap baris mutasi bank_statements (bila amount > 0), reconciliation_items, & update cash_receipts
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_target_receipt_id := (v_item->>'matched_receipt_id')::BIGINT;
        v_stmt_amount := (v_item->>'statement_amount')::NUMERIC(18, 2);
        v_line_status := v_item->>'line_status';
        v_statement_id := NULL;

        IF v_stmt_amount > 0 THEN
            v_match_enum := CASE WHEN v_line_status = 'MATCHED' THEN 'MATCHED' ELSE 'PARTIALLY_MATCHED' END;
            INSERT INTO public.bank_statements (
                bank_account,
                transaction_date,
                amount,
                reference_no,
                source,
                match_status
            )
            VALUES (
                p_bank_account_ref,
                (v_item->>'transaction_date')::DATE,
                v_stmt_amount,
                v_item->>'statement_ref',
                'BANK_RECONCILIATION',
                v_match_enum
            )
            RETURNING statement_id INTO v_statement_id;
        END IF;

        INSERT INTO public.reconciliation_items (
            reconciliation_id,
            statement_id,
            statement_ref,
            transaction_date,
            description,
            matched_receipt_id,
            system_amount,
            statement_amount,
            variance_amount,
            line_status
        )
        VALUES (
            v_recon_id,
            v_statement_id,
            v_item->>'statement_ref',
            (v_item->>'transaction_date')::DATE,
            v_item->>'description',
            v_target_receipt_id,
            (v_item->>'system_amount')::NUMERIC(18, 2),
            v_stmt_amount,
            (v_item->>'variance_amount')::NUMERIC(18, 2),
            v_line_status
        );

        UPDATE public.cash_receipts
        SET reconciliation_status = 'RECONCILED',
            reconciliation_id = v_recon_id,
            statement_id = COALESCE(v_statement_id, statement_id),
            version = version + 1
        WHERE receipt_id = v_target_receipt_id;
    END LOOP;

    RETURN jsonb_build_object('reconciliation_id', v_recon_id);
END;
$$;
