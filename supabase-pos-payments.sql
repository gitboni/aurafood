-- ============================================================
-- Pagos mixtos en el POS (efectivo + tarjeta + transferencia)
-- Solo hace falta en modo Supabase; el modo SQLite local lo
-- aplica solo al arrancar.
-- ============================================================
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS payment_details jsonb;

COMMENT ON COLUMN public.orders.payment_details IS
  'Desglose de pago mixto: {"cash":n,"card":n,"transfer":n,"change":n,"people":[{"person":n,"method":"cash|card|transfer","amount":n}]}' ;

-- Ranking del POS: solo órdenes entregadas, agregado por la base de datos.
-- SECURITY INVOKER conserva las políticas RLS de cada restaurante.
CREATE OR REPLACE FUNCTION public.top_selling_products(
  p_restaurant_id uuid,
  p_since timestamptz
)
RETURNS TABLE(product_id uuid, quantity_sold bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT oi.product_id, SUM(oi.quantity)::bigint AS quantity_sold
  FROM public.order_items AS oi
  INNER JOIN public.orders AS o
    ON o.id = oi.order_id AND o.restaurant_id = oi.restaurant_id
  WHERE oi.restaurant_id = p_restaurant_id
    AND oi.created_at >= p_since
    AND o.status = 'delivered'
  GROUP BY oi.product_id
  ORDER BY quantity_sold DESC, oi.product_id ASC
  LIMIT 12;
$$;

GRANT EXECUTE ON FUNCTION public.top_selling_products(uuid, timestamptz) TO authenticated;
