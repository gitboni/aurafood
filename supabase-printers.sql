-- ============================================================
-- Impresoras de red y cola de impresión.
-- Ojo: la impresión de red la hace el SERVIDOR abriendo una conexión
-- a la IP de la impresora (puerto 9100). Funciona con el modo local
-- (servidor en el restaurante). Con la app en Vercel el servidor no
-- llega a la red del local: hará falta un agente de impresión.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.printers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id   uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  name            text NOT NULL,
  host            text NOT NULL,
  port            integer NOT NULL DEFAULT 9100,
  paper_width     integer NOT NULL DEFAULT 80 CHECK (paper_width IN (58, 80)),
  prints_receipts boolean DEFAULT false,
  prints_kitchen  boolean DEFAULT true,
  category_ids    jsonb,
  open_drawer     boolean DEFAULT false,
  beep            boolean DEFAULT false,
  active          boolean DEFAULT true,
  created_at      timestamptz DEFAULT now()
);
ALTER TABLE public.printers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "printers_read" ON public.printers;
CREATE POLICY "printers_read" ON public.printers FOR SELECT TO authenticated
  USING (restaurant_id = public.current_restaurant_id() OR public.is_super_admin());
DROP POLICY IF EXISTS "printers_admin_write" ON public.printers;
CREATE POLICY "printers_admin_write" ON public.printers FOR ALL TO authenticated
  USING ((public.is_admin() AND restaurant_id = public.current_restaurant_id()) OR public.is_super_admin())
  WITH CHECK ((public.is_admin() AND restaurant_id = public.current_restaurant_id()) OR public.is_super_admin());

CREATE TABLE IF NOT EXISTS public.print_jobs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  printer_id    uuid REFERENCES public.printers(id) ON DELETE CASCADE,
  kind          text NOT NULL,
  order_id      uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  label         text,
  payload       text NOT NULL,
  status        text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'printing', 'done', 'error')),
  attempts      integer NOT NULL DEFAULT 0,
  last_error    text,
  created_at    timestamptz DEFAULT now(),
  printed_at    timestamptz
);
CREATE INDEX IF NOT EXISTS idx_print_jobs_status ON public.print_jobs (restaurant_id, status);
CREATE INDEX IF NOT EXISTS idx_print_jobs_order ON public.print_jobs (order_id, kind);
ALTER TABLE public.print_jobs ENABLE ROW LEVEL SECURITY;

-- El personal solo lee la cola; la escribe el servidor (service role) por /api/print
DROP POLICY IF EXISTS "print_jobs_read" ON public.print_jobs;
CREATE POLICY "print_jobs_read" ON public.print_jobs FOR SELECT TO authenticated
  USING (restaurant_id = public.current_restaurant_id() OR public.is_super_admin());

DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.print_jobs; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
