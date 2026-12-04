-- ============================================================
-- Cobro separado del estado de cocina.
--   paid_at          : cuándo se cobró (NULL = pedido QR por cobrar)
--   invoice_order_id : al cobrar una mesa junta, la orden que lleva
--                      la factura y el NCF (las demás apuntan a ella)
-- Solo hace falta en modo Supabase; el modo SQLite local lo aplica
-- solo al arrancar.
-- ============================================================
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS paid_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS invoice_order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL;

-- Órdenes anteriores: las del POS y las QR ya facturadas (con turno) están cobradas
UPDATE public.orders
SET paid_at = COALESCE(updated_at, created_at)
WHERE paid_at IS NULL AND status <> 'cancelled' AND (source <> 'qr' OR shift_id IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_orders_qr_unpaid ON public.orders (restaurant_id, created_at)
  WHERE source = 'qr' AND paid_at IS NULL;
