-- ============================================================
-- Llamadas desde la mesa (menú QR): "Llamar al mesero" y "Pedir la cuenta".
-- El cliente las crea por /api/menu/call (service role); el personal del
-- restaurante las ve en la campana del POS, cocina y salón y las marca
-- como atendidas. Solo hace falta en modo Supabase; el modo SQLite local
-- crea la tabla al arrancar.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.service_calls (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id    uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  table_label      text NOT NULL,
  kind             text NOT NULL DEFAULT 'waiter' CHECK (kind IN ('waiter', 'bill')),
  order_id         uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  created_at       timestamptz DEFAULT now(),
  attended_at      timestamptz,
  attended_by_name text
);
CREATE INDEX IF NOT EXISTS idx_service_calls_open ON public.service_calls (restaurant_id, status);
ALTER TABLE public.service_calls ENABLE ROW LEVEL SECURITY;

-- Personal del restaurante: ver y marcar atendidas (anónimos: nada)
DROP POLICY IF EXISTS "service_calls_staff_read" ON public.service_calls;
CREATE POLICY "service_calls_staff_read" ON public.service_calls FOR SELECT TO authenticated
  USING (restaurant_id = public.current_restaurant_id() OR public.is_super_admin());
DROP POLICY IF EXISTS "service_calls_staff_update" ON public.service_calls;
CREATE POLICY "service_calls_staff_update" ON public.service_calls FOR UPDATE TO authenticated
  USING (restaurant_id = public.current_restaurant_id() OR public.is_super_admin())
  WITH CHECK (restaurant_id = public.current_restaurant_id() OR public.is_super_admin());

-- Tiempo real para la campana del personal
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.service_calls;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Agotados en vivo en el menú: el catálogo también debe emitir cambios
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.products; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.combos; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.modifiers; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.categories; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
