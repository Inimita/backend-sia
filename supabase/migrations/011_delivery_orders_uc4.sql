-- ============================================================================
-- MIGRASI 011: VERIFIKASI STOK, DELIVERY ORDERS (PARTIAL SHIPMENT),
--              STOCK MOVEMENTS, CARRIER METADATA, & SIGNED DO (UC4)
-- Bersifat aditif & non-destruktif terhadap 010_revenue_tables.sql.
-- Tidak menyentuh tabel inti milik tim lain (users, mitra_bisnis, transaksi, tasks).
-- ============================================================================

-- 1. Kolom metadata tambahan pada public.delivery_orders
ALTER TABLE public.delivery_orders
    ADD COLUMN IF NOT EXISTS created_by UUID,
    ADD COLUMN IF NOT EXISTS dispatched_at TIMESTAMPTZ DEFAULT now(),
    ADD COLUMN IF NOT EXISTS signed_by_user_id UUID,
    ADD COLUMN IF NOT EXISTS notes TEXT,
    ADD COLUMN IF NOT EXISTS sign_notes TEXT;

-- 2. Kolom detail kendaraan/pengemudi/resi pada public.delivery_allocations
ALTER TABLE public.delivery_allocations
    ADD COLUMN IF NOT EXISTS vehicle_plate TEXT,
    ADD COLUMN IF NOT EXISTS driver_name TEXT,
    ADD COLUMN IF NOT EXISTS tracking_number TEXT;

-- Izinkan load_amount >= 0 pada delivery_allocations (aman untuk item sampel/promo Rp0)
ALTER TABLE public.delivery_allocations
    DROP CONSTRAINT IF EXISTS delivery_allocations_load_amount_check;

ALTER TABLE public.delivery_allocations
    ADD CONSTRAINT delivery_allocations_load_amount_check CHECK (load_amount >= 0);

-- 3. Tabel log mutasi stok khusus domain revenue (terisolasi dari tabel Core)
CREATE TABLE IF NOT EXISTS public.revenue_stock_movements (
    movement_id    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    movement_code  TEXT NOT NULL UNIQUE,
    do_id          BIGINT NOT NULL REFERENCES public.delivery_orders(do_id) ON DELETE CASCADE ON UPDATE CASCADE,
    so_id          BIGINT NOT NULL REFERENCES public.sales_orders(so_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    product_id     BIGINT NOT NULL,
    warehouse_id   TEXT,
    movement_type  TEXT NOT NULL DEFAULT 'OUT' CHECK (movement_type IN ('OUT', 'IN_RETURN')),
    quantity       INTEGER NOT NULL CHECK (quantity > 0),
    unit_cost      NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    created_by     UUID NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_revenue_stock_movements_do_id
    ON public.revenue_stock_movements(do_id);

CREATE INDEX IF NOT EXISTS idx_revenue_stock_movements_so_id
    ON public.revenue_stock_movements(so_id);

-- 4. Seed armada default pada public.carriers (idempoten)
INSERT INTO public.carriers (carrier_code, carrier_name, status)
VALUES
    ('INTERNAL-FLEET', 'Armada Internal Perusahaan', 'ACTIVE'),
    ('JNE-LOGISTICS', 'JNE Logistics', 'ACTIVE'),
    ('SICEPAT-CARGO', 'SiCepat Cargo', 'ACTIVE')
ON CONFLICT (carrier_code) DO NOTHING;

-- 5. Fungsi Transaksi Atomik: Pembuatan DO + Stock_Movement + Carrier + Update Status SO
CREATE OR REPLACE FUNCTION public.rev_create_delivery_order_tx(
    p_so_id BIGINT,
    p_do_number TEXT,
    p_delivery_date DATE,
    p_actor_id UUID,
    p_notes TEXT,
    p_items JSONB,
    p_carrier_id BIGINT DEFAULT NULL,
    p_route TEXT DEFAULT 'STANDARD',
    p_vehicle_plate TEXT DEFAULT NULL,
    p_driver_name TEXT DEFAULT NULL,
    p_tracking_number TEXT DEFAULT NULL,
    p_warehouse_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_so RECORD;
    v_item JSONB;
    v_product_id BIGINT;
    v_qty_shipped INTEGER;
    v_unit_cost NUMERIC(18, 2);
    v_ordered_qty INTEGER;
    v_unit_price NUMERIC(18, 2);
    v_already_shipped INTEGER;
    v_load_amount NUMERIC(18, 2) := 0;
    v_do_id BIGINT;
    v_movement_id BIGINT;
    v_movement_ids JSONB := '[]'::JSONB;
    v_line_idx INTEGER := 0;
    v_total_ordered BIGINT := 0;
    v_total_shipped BIGINT := 0;
    v_new_so_status public.order_status_enum;
    v_carrier_status public.entity_status_enum;
BEGIN
    -- Kunci baris Sales Order untuk mencegah race condition over-shipment paralel
    SELECT so_id, order_status, version
    INTO v_so
    FROM public.sales_orders
    WHERE so_id = p_so_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SALES_ORDER_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    IF v_so.order_status NOT IN ('CONFIRMED', 'PARTIALLY_DELIVERED') THEN
        RAISE EXCEPTION 'INVALID_SO_STATUS: %', v_so.order_status USING ERRCODE = 'P0003';
    END IF;

    -- Kunci seluruh DO aktif milik SO ini
    PERFORM 1
    FROM public.delivery_orders
    WHERE so_id = p_so_id AND delivery_status <> 'CANCELLED'
    FOR UPDATE;

    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'OVER_SHIPMENT_NOT_ALLOWED: daftar item pengiriman kosong' USING ERRCODE = 'P0004';
    END IF;

    -- Validasi setiap baris item terhadap sisa kuantitas SO
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_product_id := (v_item->>'product_id')::BIGINT;
        v_qty_shipped := (v_item->>'qty_shipped')::INTEGER;

        IF v_qty_shipped IS NULL OR v_qty_shipped <= 0 THEN
            RAISE EXCEPTION 'OVER_SHIPMENT_NOT_ALLOWED: kuantitas kirim harus > 0' USING ERRCODE = 'P0004';
        END IF;

        SELECT COALESCE(SUM(quantity), 0), COALESCE(MAX(unit_price), 0)
        INTO v_ordered_qty, v_unit_price
        FROM public.sales_order_details
        WHERE so_id = p_so_id AND product_id = v_product_id;

        IF v_ordered_qty = 0 THEN
            RAISE EXCEPTION 'OVER_SHIPMENT_NOT_ALLOWED: produk % tidak ada pada SO %', v_product_id, p_so_id
                USING ERRCODE = 'P0004';
        END IF;

        SELECT COALESCE(SUM(dd.qty_shipped), 0)
        INTO v_already_shipped
        FROM public.delivery_details dd
        JOIN public.delivery_orders d ON d.do_id = dd.do_id
        WHERE d.so_id = p_so_id
          AND d.delivery_status <> 'CANCELLED'
          AND dd.product_id = v_product_id;

        IF (v_already_shipped + v_qty_shipped) > v_ordered_qty THEN
            RAISE EXCEPTION 'OVER_SHIPMENT_NOT_ALLOWED: produk % melebihi sisa pesanan (dipesan: %, terkirim: %, diminta: %)',
                v_product_id, v_ordered_qty, v_already_shipped, v_qty_shipped
                USING ERRCODE = 'P0004';
        END IF;

        v_load_amount := v_load_amount + (v_unit_price * v_qty_shipped);
    END LOOP;

    -- Buat header Delivery Order berstatus IN_TRANSIT
    INSERT INTO public.delivery_orders (
        so_id,
        do_number,
        delivery_date,
        delivery_status,
        created_by,
        dispatched_at,
        notes
    )
    VALUES (
        p_so_id,
        p_do_number,
        COALESCE(p_delivery_date, CURRENT_DATE),
        'IN_TRANSIT',
        p_actor_id,
        now(),
        p_notes
    )
    RETURNING do_id INTO v_do_id;

    -- Buat detail item Delivery Order + catat Stock_Movement keluar (OUT) secara atomik
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_line_idx := v_line_idx + 1;
        v_product_id := (v_item->>'product_id')::BIGINT;
        v_qty_shipped := (v_item->>'qty_shipped')::INTEGER;
        v_unit_cost := COALESCE((v_item->>'unit_cost')::NUMERIC(18, 2), 0);

        INSERT INTO public.delivery_details (do_id, product_id, qty_shipped)
        VALUES (v_do_id, v_product_id, v_qty_shipped);

        INSERT INTO public.revenue_stock_movements (
            movement_code,
            do_id,
            so_id,
            product_id,
            warehouse_id,
            movement_type,
            quantity,
            unit_cost,
            created_by
        )
        VALUES (
            format('SM-DO-%s-%s', v_do_id, lpad(v_line_idx::TEXT, 3, '0')),
            v_do_id,
            p_so_id,
            v_product_id,
            p_warehouse_id,
            'OUT',
            v_qty_shipped,
            v_unit_cost,
            p_actor_id
        )
        RETURNING movement_id INTO v_movement_id;

        v_movement_ids := v_movement_ids || to_jsonb(v_movement_id);
    END LOOP;

    -- Buat alokasi armada (jika carrier disertakan)
    IF p_carrier_id IS NOT NULL THEN
        SELECT status INTO v_carrier_status
        FROM public.carriers
        WHERE carrier_id = p_carrier_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'CARRIER_NOT_FOUND' USING ERRCODE = 'P0002';
        END IF;

        IF v_carrier_status <> 'ACTIVE' THEN
            RAISE EXCEPTION 'CARRIER_INACTIVE' USING ERRCODE = 'P0003';
        END IF;

        INSERT INTO public.delivery_allocations (
            so_id,
            do_id,
            carrier_id,
            schedule_date,
            route,
            load_amount,
            confirmation_status,
            vehicle_plate,
            driver_name,
            tracking_number
        )
        VALUES (
            p_so_id,
            v_do_id,
            p_carrier_id,
            COALESCE(p_delivery_date, CURRENT_DATE),
            COALESCE(NULLIF(btrim(p_route), ''), 'STANDARD'),
            v_load_amount,
            'CONFIRMED',
            p_vehicle_plate,
            p_driver_name,
            p_tracking_number
        );
    END IF;

    -- Hitung progres pengiriman SO secara keseluruhan
    SELECT COALESCE(SUM(quantity), 0)
    INTO v_total_ordered
    FROM public.sales_order_details
    WHERE so_id = p_so_id;

    SELECT COALESCE(SUM(dd.qty_shipped), 0)
    INTO v_total_shipped
    FROM public.delivery_details dd
    JOIN public.delivery_orders d ON d.do_id = dd.do_id
    WHERE d.so_id = p_so_id AND d.delivery_status <> 'CANCELLED';

    IF v_total_shipped >= v_total_ordered THEN
        v_new_so_status := 'PROCESSING';
    ELSE
        v_new_so_status := 'PARTIALLY_DELIVERED';
    END IF;

    UPDATE public.sales_orders
    SET order_status = v_new_so_status,
        version = version + 1
    WHERE so_id = p_so_id;

    RETURN jsonb_build_object(
        'do_id', v_do_id,
        'so_id', p_so_id,
        'so_status', v_new_so_status,
        'movement_ids', v_movement_ids
    );
END;
$$;

-- 6. Fungsi Transaksi Atomik: Konfirmasi Signed DO + Auto-Transition SO ke DELIVERED
CREATE OR REPLACE FUNCTION public.rev_sign_delivery_order_tx(
    p_do_id BIGINT,
    p_receiver_name TEXT,
    p_proof_url TEXT,
    p_signed_do_date DATE,
    p_signed_at TIMESTAMPTZ,
    p_actor_id UUID,
    p_notes TEXT DEFAULT NULL,
    p_expected_version INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_do RECORD;
    v_so RECORD;
    v_total_ordered BIGINT := 0;
    v_total_signed BIGINT := 0;
    v_unsigned_active_count INTEGER := 0;
    v_final_so_status public.order_status_enum;
BEGIN
    SELECT *
    INTO v_do
    FROM public.delivery_orders
    WHERE do_id = p_do_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'DELIVERY_ORDER_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    IF p_expected_version IS NOT NULL AND v_do.version <> p_expected_version THEN
        RAISE EXCEPTION 'VERSION_CONFLICT' USING ERRCODE = 'P0005';
    END IF;

    IF v_do.delivery_status <> 'IN_TRANSIT' THEN
        RAISE EXCEPTION 'INVALID_DO_STATUS: %', v_do.delivery_status USING ERRCODE = 'P0003';
    END IF;

    IF p_signed_do_date < v_do.delivery_date THEN
        RAISE EXCEPTION 'INVALID_SIGNED_DATE' USING ERRCODE = 'P0006';
    END IF;

    SELECT so_id, order_status
    INTO v_so
    FROM public.sales_orders
    WHERE so_id = v_do.so_id
    FOR UPDATE;

    UPDATE public.delivery_orders
    SET delivery_status = 'SIGNED',
        signed_by_name = p_receiver_name,
        signed_do_file = p_proof_url,
        signed_do_date = p_signed_do_date,
        signed_at = p_signed_at,
        signed_by_user_id = p_actor_id,
        sign_notes = p_notes,
        version = version + 1
    WHERE do_id = p_do_id;

    SELECT COALESCE(SUM(quantity), 0)
    INTO v_total_ordered
    FROM public.sales_order_details
    WHERE so_id = v_do.so_id;

    SELECT COALESCE(SUM(dd.qty_shipped), 0)
    INTO v_total_signed
    FROM public.delivery_details dd
    JOIN public.delivery_orders d ON d.do_id = dd.do_id
    WHERE d.so_id = v_do.so_id AND d.delivery_status = 'SIGNED';

    SELECT COUNT(*)
    INTO v_unsigned_active_count
    FROM public.delivery_orders
    WHERE so_id = v_do.so_id
      AND delivery_status NOT IN ('SIGNED', 'CANCELLED');

    v_final_so_status := v_so.order_status;
    IF v_total_ordered > 0 AND v_total_signed >= v_total_ordered AND v_unsigned_active_count = 0 THEN
        v_final_so_status := 'DELIVERED';
        UPDATE public.sales_orders
        SET order_status = 'DELIVERED',
            version = version + 1
        WHERE so_id = v_do.so_id;
    END IF;

    RETURN jsonb_build_object(
        'do_id', p_do_id,
        'so_id', v_do.so_id,
        'so_status', v_final_so_status
    );
END;
$$;
