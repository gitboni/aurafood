-- ============================================================
-- Pedidos del menú QR con precios calculados en el servidor.
-- Ahora el menú crea los pedidos por /api/orders/qr (con service role),
-- que lee los precios de la base. Se quitan las políticas que dejaban
-- a un anónimo insertar órdenes y líneas con el total que él quisiera.
-- Solo hace falta en modo Supabase; el modo SQLite local ya lo aplica.
-- Despliega antes la versión de la app que usa /api/orders/qr.
-- ============================================================
DROP POLICY IF EXISTS "orders_qr_insert" ON public.orders;
DROP POLICY IF EXISTS "order_items_qr_insert" ON public.order_items;
