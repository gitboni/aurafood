-- ============================================================
-- QR propio por mesa: cada mesa tiene un código que no se puede
-- adivinar; el menú confirma la mesa con él (/api/menu/table) y los
-- pedidos y llamadas usan la mesa de ese código.
-- Opción para exigirlo (settings.qr_require_table).
-- Solo hace falta en modo Supabase; el modo SQLite local lo aplica
-- solo al arrancar.
-- ============================================================
CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE public.floor_tables
  ADD COLUMN IF NOT EXISTS qr_token text DEFAULT encode(gen_random_bytes(6), 'hex');
UPDATE public.floor_tables SET qr_token = encode(gen_random_bytes(6), 'hex') WHERE qr_token IS NULL OR qr_token = '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_floor_tables_qr_token ON public.floor_tables (restaurant_id, qr_token);

ALTER TABLE public.settings ADD COLUMN IF NOT EXISTS qr_require_table boolean DEFAULT false;
