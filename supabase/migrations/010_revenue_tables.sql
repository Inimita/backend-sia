-- ============================================================================
-- MIGRASI 010: SIKLUS PENDAPATAN (MODE ISOLASI - TANPA FK KE TABEL CORE)
-- Aman dijalankan di database Supabase bersama tanpa menyentuh tabel siklus lain.
-- ============================================================================

-- 1. ENUM TYPES (Aman jika sudah pernah dibuat sebelumnya)
DO $$ BEGIN CREATE TYPE public.entity_status_enum AS ENUM ('ACTIVE', 'INACTIVE', 'SUSPENDED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.customer_type_enum AS ENUM ('B2B', 'B2C', 'DISTRIBUTOR', 'RETAIL', 'CORPORATE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.order_channel_enum AS ENUM ('DIRECT', 'PORTAL', 'EMAIL', 'PHONE', 'EDI', 'MARKETPLACE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.order_status_enum AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'CONFIRMED', 'PROCESSING', 'PARTIALLY_DELIVERED', 'DELIVERED', 'COMPLETED', 'CANCELLED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.credit_status_enum AS ENUM ('NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED', 'ON_HOLD'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.approval_status_enum AS ENUM ('PENDING', 'APPROVED', 'REJECTED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.availability_result_enum AS ENUM ('AVAILABLE', 'PARTIAL', 'OUT_OF_STOCK'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.confirmation_status_enum AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.delivery_status_enum AS ENUM ('DRAFT', 'SCHEDULED', 'IN_TRANSIT', 'DELIVERED', 'SIGNED', 'CANCELLED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.invoice_status_enum AS ENUM ('DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'WRITTEN_OFF', 'CANCELLED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.ar_transaction_type_enum AS ENUM ('INVOICE', 'PAYMENT', 'CREDIT_NOTE', 'WRITE_OFF', 'ADJUSTMENT'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.match_status_enum AS ENUM ('UNMATCHED', 'PARTIALLY_MATCHED', 'MATCHED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.payment_method_enum AS ENUM ('BANK_TRANSFER', 'VIRTUAL_ACCOUNT', 'GIRO', 'CHEQUE', 'CASH'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.receipt_status_enum AS ENUM ('DRAFT', 'SUBMITTED', 'VALIDATED', 'REJECTED', 'CANCELLED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.return_status_enum AS ENUM ('DRAFT', 'INSPECTED', 'APPROVED', 'REJECTED', 'COMPLETED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.item_classification_enum AS ENUM ('GOOD_RESELLABLE', 'DAMAGED', 'EXPIRED', 'SCRAP'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE public.recon_type_enum AS ENUM ('BANK', 'AR_SUBLEDGER', 'INVENTORY'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. MASTER & REFERENSI KHUSUS PENDAPATAN
CREATE TABLE IF NOT EXISTS public.customers (
    customer_id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_code     TEXT NOT NULL UNIQUE,
    customer_name     TEXT NOT NULL,
    billing_address   TEXT NOT NULL,
    shipping_address  TEXT NOT NULL,
    tax_id            TEXT UNIQUE,
    customer_type     public.customer_type_enum NOT NULL,
    region            TEXT NOT NULL,
    payment_term_days INTEGER NOT NULL DEFAULT 0 CHECK (payment_term_days >= 0),
    credit_limit      NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
    customer_status   public.entity_status_enum NOT NULL DEFAULT 'ACTIVE',
    version           INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.carriers (
    carrier_id    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    carrier_code  TEXT NOT NULL UNIQUE,
    carrier_name  TEXT NOT NULL,
    status        public.entity_status_enum NOT NULL DEFAULT 'ACTIVE'
);

CREATE TABLE IF NOT EXISTS public.discount_rules (
    rule_id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    product_id     BIGINT NOT NULL, -- FK ke Core products disambung di migrasi 019
    min_qty        INTEGER NOT NULL CHECK (min_qty > 0),
    max_qty        INTEGER CHECK (max_qty IS NULL OR max_qty >= min_qty),
    discount_rate  NUMERIC(5, 2) NOT NULL CHECK (discount_rate >= 0 AND discount_rate <= 100),
    margin_limit   NUMERIC(5, 2) NOT NULL CHECK (margin_limit >= 0 AND margin_limit <= 100)
);

CREATE TABLE IF NOT EXISTS public.price_lists (
    price_list_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    product_id     BIGINT NOT NULL, -- FK ke Core products disambung di migrasi 019
    customer_id    BIGINT REFERENCES public.customers(customer_id) ON DELETE CASCADE ON UPDATE CASCADE,
    price          NUMERIC(18, 2) NOT NULL CHECK (price >= 0),
    valid_from     DATE NOT NULL,
    valid_until    DATE,
    CONSTRAINT chk_price_list_dates CHECK (valid_until IS NULL OR valid_until >= valid_from)
);

CREATE TABLE IF NOT EXISTS public.bank_statements (
    statement_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    bank_account      TEXT NOT NULL,
    transaction_date  DATE NOT NULL,
    amount            NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
    reference_no      TEXT NOT NULL UNIQUE,
    source            TEXT NOT NULL,
    match_status      public.match_status_enum NOT NULL DEFAULT 'UNMATCHED',
    version           INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
);

-- 3. TRANSAKSI ORDER-TO-DELIVERY (UPSTREAM)
CREATE TABLE IF NOT EXISTS public.sales_orders (
    so_id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    so_number           TEXT NOT NULL UNIQUE,
    customer_id         BIGINT NOT NULL REFERENCES public.customers(customer_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    created_by          UUID NOT NULL, -- FK ke Core app_users disambung di migrasi 019
    so_date             DATE NOT NULL DEFAULT CURRENT_DATE,
    order_channel       public.order_channel_enum NOT NULL,
    customer_po_number  TEXT,
    subtotal            NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
    discount_amount     NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    total_amount        NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
    order_status        public.order_status_enum NOT NULL DEFAULT 'DRAFT',
    credit_status       public.credit_status_enum NOT NULL DEFAULT 'PENDING',
    version             INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_so_discount_lte_subtotal CHECK (discount_amount <= subtotal),
    CONSTRAINT chk_so_total_math CHECK (total_amount = subtotal - discount_amount)
);

CREATE TABLE IF NOT EXISTS public.sales_order_details (
    so_detail_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    so_id         BIGINT NOT NULL REFERENCES public.sales_orders(so_id) ON DELETE CASCADE ON UPDATE CASCADE,
    product_id    BIGINT NOT NULL, -- FK ke Core products disambung di migrasi 019
    quantity      INTEGER NOT NULL CHECK (quantity > 0),
    unit_price    NUMERIC(18, 2) NOT NULL CHECK (unit_price >= 0),
    line_total    NUMERIC(18, 2) GENERATED ALWAYS AS (quantity * unit_price) STORED
);

CREATE TABLE IF NOT EXISTS public.discount_authorizations (
    auth_id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    so_id               BIGINT NOT NULL UNIQUE REFERENCES public.sales_orders(so_id) ON DELETE CASCADE ON UPDATE CASCADE,
    requested_discount  NUMERIC(5, 2) NOT NULL CHECK (requested_discount > 0 AND requested_discount <= 100),
    business_reason     TEXT NOT NULL,
    authorized_by       UUID, -- FK ke Core app_users disambung di migrasi 019
    authorized_at       TIMESTAMPTZ,
    auth_status         public.approval_status_enum NOT NULL DEFAULT 'PENDING',
    version             INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
);

CREATE TABLE IF NOT EXISTS public.stock_checks (
    check_id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    so_id                BIGINT NOT NULL REFERENCES public.sales_orders(so_id) ON DELETE CASCADE ON UPDATE CASCADE,
    product_id           BIGINT NOT NULL,
    qty_system           INTEGER NOT NULL CHECK (qty_system >= 0),
    qty_physical         INTEGER NOT NULL CHECK (qty_physical >= 0),
    qty_difference       INTEGER GENERATED ALWAYS AS (qty_physical - qty_system) STORED,
    availability_result  public.availability_result_enum NOT NULL,
    checked_by           UUID NOT NULL,
    check_datetime       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.credit_approvals (
    approval_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    so_id            BIGINT NOT NULL UNIQUE REFERENCES public.sales_orders(so_id) ON DELETE CASCADE ON UPDATE CASCADE,
    credit_exposure  NUMERIC(18, 2) NOT NULL CHECK (credit_exposure >= 0),
    remaining_limit  NUMERIC(18, 2) NOT NULL,
    decision         public.approval_status_enum NOT NULL DEFAULT 'PENDING',
    reviewed_by      UUID,
    review_datetime  TIMESTAMPTZ,
    notes            TEXT,
    version          INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
);

CREATE TABLE IF NOT EXISTS public.delivery_orders (
    do_id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    so_id            BIGINT NOT NULL REFERENCES public.sales_orders(so_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    do_number        TEXT NOT NULL UNIQUE,
    delivery_date    DATE NOT NULL DEFAULT CURRENT_DATE,
    delivery_status  public.delivery_status_enum NOT NULL DEFAULT 'DRAFT',
    signed_by_name   TEXT,
    signed_do_file   TEXT,
    signed_do_date   DATE,
    signed_at        TIMESTAMPTZ,
    version          INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_do_signed_date CHECK (signed_do_date IS NULL OR signed_do_date >= delivery_date),
    CONSTRAINT chk_do_signed_evidence CHECK (
        delivery_status <> 'SIGNED'
        OR (signed_by_name IS NOT NULL AND signed_do_file IS NOT NULL AND signed_do_date IS NOT NULL)
    )
);

CREATE TABLE IF NOT EXISTS public.delivery_allocations (
    allocation_id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    so_id                BIGINT NOT NULL REFERENCES public.sales_orders(so_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    do_id                BIGINT UNIQUE REFERENCES public.delivery_orders(do_id) ON DELETE SET NULL ON UPDATE CASCADE,
    carrier_id           BIGINT NOT NULL REFERENCES public.carriers(carrier_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    schedule_date        DATE NOT NULL,
    route                TEXT NOT NULL,
    load_amount          NUMERIC(18, 2) NOT NULL CHECK (load_amount > 0),
    confirmation_status  public.confirmation_status_enum NOT NULL DEFAULT 'PENDING',
    version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
);

CREATE TABLE IF NOT EXISTS public.delivery_details (
    do_detail_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    do_id         BIGINT NOT NULL REFERENCES public.delivery_orders(do_id) ON DELETE CASCADE ON UPDATE CASCADE,
    product_id    BIGINT NOT NULL,
    qty_shipped   INTEGER NOT NULL CHECK (qty_shipped > 0)
);

-- 4. TRANSAKSI BILLING-TO-CASH & ADJUSTMENTS (DOWNSTREAM)
CREATE TABLE IF NOT EXISTS public.invoices (
    invoice_id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    invoice_number   TEXT NOT NULL UNIQUE,
    do_id            BIGINT NOT NULL UNIQUE REFERENCES public.delivery_orders(do_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    invoice_date     DATE NOT NULL DEFAULT CURRENT_DATE,
    due_date         DATE NOT NULL,
    subtotal         NUMERIC(18, 2) NOT NULL CHECK (subtotal >= 0),
    discount_amount  NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    dpp              NUMERIC(18, 2) NOT NULL CHECK (dpp >= 0),
    ppn              NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (ppn >= 0),
    total_amount     NUMERIC(18, 2) NOT NULL CHECK (total_amount >= 0),
    efaktur_number   TEXT UNIQUE,
    invoice_status   public.invoice_status_enum NOT NULL DEFAULT 'DRAFT',
    created_by       UUID NOT NULL,
    version          INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_invoice_due_date CHECK (due_date >= invoice_date),
    CONSTRAINT chk_invoice_dpp_math CHECK (dpp = subtotal - discount_amount),
    CONSTRAINT chk_invoice_total_math CHECK (total_amount = dpp + ppn)
);

CREATE TABLE IF NOT EXISTS public.invoice_details (
    invoice_detail_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    invoice_id         BIGINT NOT NULL REFERENCES public.invoices(invoice_id) ON DELETE CASCADE ON UPDATE CASCADE,
    product_id         BIGINT NOT NULL,
    quantity           INTEGER NOT NULL CHECK (quantity > 0),
    unit_price         NUMERIC(18, 2) NOT NULL CHECK (unit_price >= 0),
    line_total         NUMERIC(18, 2) GENERATED ALWAYS AS (quantity * unit_price) STORED
);

CREATE TABLE IF NOT EXISTS public.ar_ledgers (
    ar_ledger_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id       BIGINT NOT NULL REFERENCES public.customers(customer_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    invoice_id        BIGINT REFERENCES public.invoices(invoice_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    transaction_type  public.ar_transaction_type_enum NOT NULL,
    transaction_date  DATE NOT NULL DEFAULT CURRENT_DATE,
    debit             NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
    credit            NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
    balance           NUMERIC(18, 2) NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.cash_receipts (
    receipt_id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    receipt_number   TEXT NOT NULL UNIQUE,
    customer_id      BIGINT NOT NULL REFERENCES public.customers(customer_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    statement_id     BIGINT UNIQUE REFERENCES public.bank_statements(statement_id) ON DELETE SET NULL ON UPDATE CASCADE,
    receipt_date     DATE NOT NULL DEFAULT CURRENT_DATE,
    amount_received  NUMERIC(18, 2) NOT NULL CHECK (amount_received > 0),
    payment_method   public.payment_method_enum NOT NULL,
    proof_reference  TEXT,
    receipt_status   public.receipt_status_enum NOT NULL DEFAULT 'DRAFT',
    input_by         UUID NOT NULL,
    validated_by     UUID,
    version          INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_receipt_sod CHECK (validated_by IS NULL OR validated_by <> input_by)
);

CREATE TABLE IF NOT EXISTS public.receipt_allocations (
    allocation_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    receipt_id      BIGINT NOT NULL REFERENCES public.cash_receipts(receipt_id) ON DELETE CASCADE ON UPDATE CASCADE,
    invoice_id      BIGINT NOT NULL REFERENCES public.invoices(invoice_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    applied_amount  NUMERIC(18, 2) NOT NULL CHECK (applied_amount > 0),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (receipt_id, invoice_id)
);

CREATE TABLE IF NOT EXISTS public.sales_returns (
    return_id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    return_number  TEXT NOT NULL UNIQUE,
    so_id          BIGINT NOT NULL REFERENCES public.sales_orders(so_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    invoice_id     BIGINT NOT NULL REFERENCES public.invoices(invoice_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    do_id          BIGINT NOT NULL REFERENCES public.delivery_orders(do_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    return_date    DATE NOT NULL DEFAULT CURRENT_DATE,
    return_reason  TEXT NOT NULL,
    return_status  public.return_status_enum NOT NULL DEFAULT 'DRAFT',
    checked_by     UUID NOT NULL,
    authorized_by  UUID,
    version        INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_return_sod CHECK (authorized_by IS NULL OR authorized_by <> checked_by)
);

CREATE TABLE IF NOT EXISTS public.sales_return_details (
    return_detail_id     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    return_id            BIGINT NOT NULL REFERENCES public.sales_returns(return_id) ON DELETE CASCADE ON UPDATE CASCADE,
    product_id           BIGINT NOT NULL,
    quantity             INTEGER NOT NULL CHECK (quantity > 0),
    batch_no             TEXT,
    item_classification  public.item_classification_enum NOT NULL
);

CREATE TABLE IF NOT EXISTS public.credit_notes (
    cn_id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    cn_number   TEXT NOT NULL UNIQUE,
    return_id   BIGINT NOT NULL UNIQUE REFERENCES public.sales_returns(return_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    invoice_id  BIGINT NOT NULL REFERENCES public.invoices(invoice_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    cn_date     DATE NOT NULL DEFAULT CURRENT_DATE,
    cn_amount   NUMERIC(18, 2) NOT NULL CHECK (cn_amount > 0),
    issued_by   UUID NOT NULL,
    version     INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.write_offs (
    write_off_id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    invoice_id           BIGINT NOT NULL UNIQUE REFERENCES public.invoices(invoice_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    journal_id           BIGINT UNIQUE, -- FK ke Core journals disambung di migrasi 019
    aging_days           INTEGER NOT NULL CHECK (aging_days > 0),
    outstanding_balance  NUMERIC(18, 2) NOT NULL CHECK (outstanding_balance > 0),
    reason               TEXT NOT NULL,
    write_off_status     public.approval_status_enum NOT NULL DEFAULT 'PENDING',
    submitted_by         UUID NOT NULL,
    authorized_by        UUID,
    version              INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_write_off_sod CHECK (authorized_by IS NULL OR authorized_by <> submitted_by)
);

CREATE TABLE IF NOT EXISTS public.reconciliations (
    reconciliation_id  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    recon_type         public.recon_type_enum NOT NULL,
    period             TEXT NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
    book_balance       NUMERIC(18, 2) NOT NULL,
    bank_balance       NUMERIC(18, 2) NOT NULL,
    difference         NUMERIC(18, 2) GENERATED ALWAYS AS (book_balance - bank_balance) STORED,
    recon_status       public.approval_status_enum NOT NULL DEFAULT 'PENDING',
    prepared_by        UUID NOT NULL,
    reviewed_by        UUID,
    version            INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_recon_sod CHECK (reviewed_by IS NULL OR reviewed_by <> prepared_by),
    UNIQUE (recon_type, period)
);

-- 5. INDEXING
CREATE INDEX IF NOT EXISTS idx_discount_rules_product_id ON public.discount_rules(product_id);
CREATE INDEX IF NOT EXISTS idx_price_lists_product_id ON public.price_lists(product_id);
CREATE INDEX IF NOT EXISTS idx_price_lists_customer_id ON public.price_lists(customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_orders_customer_id ON public.sales_orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_orders_created_by ON public.sales_orders(created_by);
CREATE INDEX IF NOT EXISTS idx_sales_order_details_so_id ON public.sales_order_details(so_id);
CREATE INDEX IF NOT EXISTS idx_sales_order_details_product_id ON public.sales_order_details(product_id);
CREATE INDEX IF NOT EXISTS idx_discount_authorizations_authorized_by ON public.discount_authorizations(authorized_by);
CREATE INDEX IF NOT EXISTS idx_stock_checks_so_id ON public.stock_checks(so_id);
CREATE INDEX IF NOT EXISTS idx_stock_checks_product_id ON public.stock_checks(product_id);
CREATE INDEX IF NOT EXISTS idx_credit_approvals_reviewed_by ON public.credit_approvals(reviewed_by);
CREATE INDEX IF NOT EXISTS idx_delivery_orders_so_id ON public.delivery_orders(so_id);
CREATE INDEX IF NOT EXISTS idx_delivery_allocations_so_id ON public.delivery_allocations(so_id);
CREATE INDEX IF NOT EXISTS idx_delivery_allocations_carrier_id ON public.delivery_allocations(carrier_id);
CREATE INDEX IF NOT EXISTS idx_delivery_details_do_id ON public.delivery_details(do_id);
CREATE INDEX IF NOT EXISTS idx_invoices_created_by ON public.invoices(created_by);
CREATE INDEX IF NOT EXISTS idx_invoice_details_invoice_id ON public.invoice_details(invoice_id);
CREATE INDEX IF NOT EXISTS idx_ar_ledgers_customer_id ON public.ar_ledgers(customer_id);
CREATE INDEX IF NOT EXISTS idx_ar_ledgers_invoice_id ON public.ar_ledgers(invoice_id);
CREATE INDEX IF NOT EXISTS idx_cash_receipts_customer_id ON public.cash_receipts(customer_id);
CREATE INDEX IF NOT EXISTS idx_receipt_allocations_receipt_id ON public.receipt_allocations(receipt_id);
CREATE INDEX IF NOT EXISTS idx_receipt_allocations_invoice_id ON public.receipt_allocations(invoice_id);
CREATE INDEX IF NOT EXISTS idx_sales_returns_so_id ON public.sales_returns(so_id);
CREATE INDEX IF NOT EXISTS idx_sales_returns_invoice_id ON public.sales_returns(invoice_id);
CREATE INDEX IF NOT EXISTS idx_sales_returns_do_id ON public.sales_returns(do_id);
CREATE INDEX IF NOT EXISTS idx_sales_return_details_return_id ON public.sales_return_details(return_id);
CREATE INDEX IF NOT EXISTS idx_credit_notes_invoice_id ON public.credit_notes(invoice_id);
CREATE INDEX IF NOT EXISTS idx_reconciliations_prepared_by ON public.reconciliations(prepared_by);

-- 6. TRIGGERS INTERNAL PENDAPATAN (Auto updated_at & Business Invariants)
CREATE OR REPLACE FUNCTION public.rev_touch_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

DO $$
DECLARE
    t TEXT;
    rev_tables TEXT[] := ARRAY[
        'customers', 'sales_orders', 'delivery_orders', 'invoices',
        'cash_receipts', 'sales_returns', 'write_offs', 'reconciliations'
    ];
BEGIN
    FOREACH t IN ARRAY rev_tables LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;', t, t);
        EXECUTE format(
            'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.rev_touch_updated_at();',
            t, t
        );
    END LOOP;
END $$;

-- Invariant: Invoice wajib berasal dari Delivery Order berstatus SIGNED
CREATE OR REPLACE FUNCTION public.validate_invoice_requires_signed_do()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
    v_do RECORD;
BEGIN
    SELECT delivery_status, signed_by_name, signed_do_file, signed_do_date
    INTO v_do FROM public.delivery_orders WHERE do_id = NEW.do_id;

    IF NOT FOUND OR v_do.delivery_status <> 'SIGNED'
       OR v_do.signed_by_name IS NULL OR v_do.signed_do_file IS NULL OR v_do.signed_do_date IS NULL THEN
        RAISE EXCEPTION 'Invoice tidak dapat diterbitkan: Delivery Order % belum berstatus SIGNED dengan bukti lengkap.', NEW.do_id;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_invoice_signed_do ON public.invoices;
CREATE TRIGGER trg_validate_invoice_signed_do
    BEFORE INSERT ON public.invoices
    FOR EACH ROW EXECUTE FUNCTION public.validate_invoice_requires_signed_do();

-- Invariant: Cegah over-allocation pada pembayaran parsial
CREATE OR REPLACE FUNCTION public.validate_receipt_allocation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
    v_receipt_amount    NUMERIC(18, 2);
    v_receipt_customer  BIGINT;
    v_allocated_receipt NUMERIC(18, 2);
    v_invoice_total     NUMERIC(18, 2);
    v_invoice_customer  BIGINT;
    v_allocated_invoice NUMERIC(18, 2);
    v_credited_invoice  NUMERIC(18, 2);
BEGIN
    SELECT amount_received, customer_id INTO v_receipt_amount, v_receipt_customer
    FROM public.cash_receipts WHERE receipt_id = NEW.receipt_id FOR UPDATE;

    SELECT i.total_amount, so.customer_id INTO v_invoice_total, v_invoice_customer
    FROM public.invoices i
    JOIN public.delivery_orders d ON d.do_id = i.do_id
    JOIN public.sales_orders so ON so.so_id = d.so_id
    WHERE i.invoice_id = NEW.invoice_id FOR UPDATE;

    IF v_receipt_customer <> v_invoice_customer THEN
        RAISE EXCEPTION 'Customer pada Cash Receipt tidak cocok dengan Customer pada Invoice.';
    END IF;

    SELECT COALESCE(SUM(applied_amount), 0) INTO v_allocated_receipt
    FROM public.receipt_allocations
    WHERE receipt_id = NEW.receipt_id AND (TG_OP = 'INSERT' OR allocation_id <> OLD.allocation_id);

    IF (v_allocated_receipt + NEW.applied_amount) > v_receipt_amount THEN
        RAISE EXCEPTION 'Over-allocation pada Receipt %: total alokasi melebihi nominal diterima (%).', NEW.receipt_id, v_receipt_amount;
    END IF;

    SELECT COALESCE(SUM(applied_amount), 0) INTO v_allocated_invoice
    FROM public.receipt_allocations
    WHERE invoice_id = NEW.invoice_id AND (TG_OP = 'INSERT' OR allocation_id <> OLD.allocation_id);

    SELECT COALESCE(SUM(cn_amount), 0) INTO v_credited_invoice
    FROM public.credit_notes WHERE invoice_id = NEW.invoice_id;

    IF (v_allocated_invoice + v_credited_invoice + NEW.applied_amount) > v_invoice_total THEN
        RAISE EXCEPTION 'Over-allocation pada Invoice %: total pembayaran + credit note melebihi tagihan (%).', NEW.invoice_id, v_invoice_total;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_receipt_allocation ON public.receipt_allocations;
CREATE TRIGGER trg_validate_receipt_allocation
    BEFORE INSERT OR UPDATE ON public.receipt_allocations
    FOR EACH ROW EXECUTE FUNCTION public.validate_receipt_allocation();

-- Invariant: Separation of Duties (notCreator) untuk Discount & Credit Approval
CREATE OR REPLACE FUNCTION public.enforce_so_approval_sod()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
    v_creator UUID;
    v_actor   UUID;
BEGIN
    SELECT created_by INTO v_creator FROM public.sales_orders WHERE so_id = NEW.so_id;

    IF TG_TABLE_NAME = 'discount_authorizations' THEN
        v_actor := NEW.authorized_by;
    ELSIF TG_TABLE_NAME = 'credit_approvals' THEN
        v_actor := NEW.reviewed_by;
    END IF;

    IF v_actor IS NOT NULL AND v_actor = v_creator THEN
        RAISE EXCEPTION 'Pelanggaran Separation of Duties: pembuat Sales Order tidak boleh menyetujui dokumennya sendiri.';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_discount_auth_sod ON public.discount_authorizations;
CREATE TRIGGER trg_discount_auth_sod
    BEFORE INSERT OR UPDATE ON public.discount_authorizations
    FOR EACH ROW EXECUTE FUNCTION public.enforce_so_approval_sod();

DROP TRIGGER IF EXISTS trg_credit_approval_sod ON public.credit_approvals;
CREATE TRIGGER trg_credit_approval_sod
    BEFORE INSERT OR UPDATE ON public.credit_approvals
    FOR EACH ROW EXECUTE FUNCTION public.enforce_so_approval_sod();
