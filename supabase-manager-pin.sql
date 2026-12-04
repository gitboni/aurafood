-- ============================================================
-- PIN del gerente cifrado y comprobado en el servidor.
-- Antes estaba en texto plano en settings.manager_pin y el navegador
-- lo leía para compararlo. Solo hace falta en modo Supabase; el modo
-- SQLite local lo aplica solo al arrancar.
-- Requiere pgcrypto (activa por defecto en Supabase).
-- ============================================================
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Tabla sin políticas de lectura: solo la usan las funciones.
CREATE TABLE IF NOT EXISTS public.manager_pins (
  restaurant_id uuid PRIMARY KEY REFERENCES public.restaurants(id) ON DELETE CASCADE,
  pin_hash      text NOT NULL,
  updated_at    timestamptz DEFAULT now()
);
ALTER TABLE public.manager_pins ENABLE ROW LEVEL SECURITY;

-- Pasar los PIN existentes a la tabla cifrada y borrarlos de settings
INSERT INTO public.manager_pins (restaurant_id, pin_hash)
SELECT restaurant_id, crypt(manager_pin, gen_salt('bf'))
FROM public.settings
WHERE restaurant_id IS NOT NULL AND manager_pin ~ '^[0-9]{4,6}$'
ON CONFLICT (restaurant_id) DO NOTHING;
UPDATE public.settings SET manager_pin = NULL WHERE manager_pin IS NOT NULL;

-- Asignar o quitar (p_pin NULL) el PIN. Solo administradores del restaurante.
CREATE OR REPLACE FUNCTION public.set_manager_pin(p_restaurant_id uuid, p_pin text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.is_super_admin() OR (public.is_admin() AND p_restaurant_id = public.current_restaurant_id())) THEN
    RAISE EXCEPTION 'Solo un administrador puede cambiar el PIN';
  END IF;
  IF p_pin IS NULL OR p_pin = '' THEN
    DELETE FROM manager_pins WHERE restaurant_id = p_restaurant_id;
    RETURN true;
  END IF;
  IF p_pin !~ '^[0-9]{4,6}$' THEN RAISE EXCEPTION 'El PIN debe tener de 4 a 6 dígitos'; END IF;
  INSERT INTO manager_pins (restaurant_id, pin_hash, updated_at)
  VALUES (p_restaurant_id, crypt(p_pin, gen_salt('bf')), now())
  ON CONFLICT (restaurant_id) DO UPDATE SET pin_hash = excluded.pin_hash, updated_at = now();
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.manager_pin_status(p_restaurant_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM manager_pins WHERE restaurant_id = p_restaurant_id)
  AND (p_restaurant_id = public.current_restaurant_id() OR public.is_super_admin());
$$;

-- Devuelve { configured, ok }
CREATE OR REPLACE FUNCTION public.verify_manager_pin(p_restaurant_id uuid, p_pin text)
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_hash text;
BEGIN
  IF NOT (p_restaurant_id = public.current_restaurant_id() OR public.is_super_admin()) THEN
    RAISE EXCEPTION 'Sin permiso en este restaurante';
  END IF;
  SELECT pin_hash INTO v_hash FROM manager_pins WHERE restaurant_id = p_restaurant_id;
  IF v_hash IS NULL THEN RETURN json_build_object('configured', false, 'ok', false); END IF;
  RETURN json_build_object('configured', true, 'ok', v_hash = crypt(coalesce(p_pin, ''), v_hash));
END $$;

GRANT EXECUTE ON FUNCTION public.set_manager_pin(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.manager_pin_status(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.verify_manager_pin(uuid, text) TO authenticated;
