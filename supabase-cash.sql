-- ============================================================
-- Caja: conteo por denominación en el corte y cierre del día.
-- Solo hace falta en modo Supabase; el modo SQLite local lo
-- aplica solo al arrancar.
-- ============================================================
ALTER TABLE public.shifts
  ADD COLUMN IF NOT EXISTS closing_breakdown jsonb,
  ADD COLUMN IF NOT EXISTS closed_by_name    text;

-- Cierre del día (reporte Z): foto inmutable de los totales
CREATE TABLE IF NOT EXISTS public.day_closures (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id  uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  business_date  date NOT NULL,
  report         jsonb NOT NULL,
  notes          text,
  closed_by      uuid REFERENCES auth.users(id),
  closed_by_name text,
  created_at     timestamptz DEFAULT now(),
  UNIQUE (restaurant_id, business_date)
);

ALTER TABLE public.day_closures ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "day_closures_read"   ON public.day_closures;
DROP POLICY IF EXISTS "day_closures_insert" ON public.day_closures;
CREATE POLICY "day_closures_read" ON public.day_closures FOR SELECT TO authenticated
  USING (restaurant_id = public.current_restaurant_id() OR public.is_super_admin());
-- Solo se crean (no se editan ni borran): el cierre es definitivo
CREATE POLICY "day_closures_insert" ON public.day_closures FOR INSERT TO authenticated
  WITH CHECK ((restaurant_id = public.current_restaurant_id() AND public.is_admin()) OR public.is_super_admin());

DROP TRIGGER IF EXISTS trg_autofill_tenant ON public.day_closures;
CREATE TRIGGER trg_autofill_tenant BEFORE INSERT ON public.day_closures
  FOR EACH ROW EXECUTE FUNCTION public.auto_fill_restaurant_id();
