-- ============================================================
-- Producción: rendimientos, unidades de compra y preparaciones
-- Solo hace falta en modo Supabase; el modo SQLite local lo
-- aplica solo al arrancar.
-- ============================================================
ALTER TABLE public.ingredients
  ADD COLUMN IF NOT EXISTS yield_pct       numeric(5,2)  DEFAULT 100,
  ADD COLUMN IF NOT EXISTS purchase_unit   text,
  ADD COLUMN IF NOT EXISTS purchase_factor numeric(12,3) DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_prep         boolean       DEFAULT false,
  ADD COLUMN IF NOT EXISTS batch_yield     numeric(12,3);

-- Componentes de una preparación (cantidades netas por lote)
CREATE TABLE IF NOT EXISTS public.prep_components (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  prep_id       uuid NOT NULL REFERENCES public.ingredients(id) ON DELETE CASCADE,
  component_id  uuid NOT NULL REFERENCES public.ingredients(id) ON DELETE CASCADE,
  quantity      numeric(12,3) NOT NULL DEFAULT 1,
  created_at    timestamptz DEFAULT now(),
  UNIQUE (prep_id, component_id)
);
CREATE INDEX IF NOT EXISTS idx_prep_components_restaurant ON public.prep_components (restaurant_id);

ALTER TABLE public.prep_components ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "prep_components_read"  ON public.prep_components;
DROP POLICY IF EXISTS "prep_components_write" ON public.prep_components;
CREATE POLICY "prep_components_read" ON public.prep_components FOR SELECT TO authenticated
  USING (restaurant_id = public.current_restaurant_id() OR public.is_super_admin());
CREATE POLICY "prep_components_write" ON public.prep_components FOR ALL TO authenticated
  USING ((restaurant_id = public.current_restaurant_id() AND public.is_admin()) OR public.is_super_admin())
  WITH CHECK ((restaurant_id = public.current_restaurant_id() AND public.is_admin()) OR public.is_super_admin());

DROP TRIGGER IF EXISTS trg_autofill_tenant ON public.prep_components;
CREATE TRIGGER trg_autofill_tenant BEFORE INSERT ON public.prep_components
  FOR EACH ROW EXECUTE FUNCTION public.auto_fill_restaurant_id();
