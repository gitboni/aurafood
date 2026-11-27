-- ============================================================
-- Códigos de cajero (PIN) para identificar quién está en la caja.
-- Solo hace falta en modo Supabase; el modo SQLite local lo
-- aplica solo al arrancar.
-- Requiere la extensión pgcrypto (activa por defecto en Supabase).
-- ============================================================
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Tabla sin políticas de lectura: nadie la lee directamente, solo las funciones.
CREATE TABLE IF NOT EXISTS public.staff_pins (
  user_id       uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  pin_hash      text NOT NULL,
  updated_at    timestamptz DEFAULT now()
);
ALTER TABLE public.staff_pins ENABLE ROW LEVEL SECURITY;

-- Asignar o borrar (p_pin NULL) el código de un usuario. Solo administradores.
CREATE OR REPLACE FUNCTION public.set_staff_pin(p_user_id uuid, p_pin text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_rest uuid;
BEGIN
  SELECT restaurant_id INTO v_rest FROM profiles WHERE id = p_user_id;
  IF v_rest IS NULL THEN RAISE EXCEPTION 'Usuario no encontrado'; END IF;
  IF NOT (public.is_super_admin() OR (public.is_admin() AND v_rest = public.current_restaurant_id())) THEN
    RAISE EXCEPTION 'Solo un administrador puede asignar códigos';
  END IF;
  IF p_pin IS NULL THEN
    DELETE FROM staff_pins WHERE user_id = p_user_id;
    RETURN true;
  END IF;
  IF p_pin !~ '^[0-9]{4,6}$' THEN RAISE EXCEPTION 'El código debe tener de 4 a 6 dígitos'; END IF;
  IF EXISTS (SELECT 1 FROM staff_pins WHERE restaurant_id = v_rest AND user_id <> p_user_id
             AND pin_hash = crypt(p_pin, pin_hash)) THEN
    RAISE EXCEPTION 'Ese código ya lo usa otra persona';
  END IF;
  INSERT INTO staff_pins (user_id, restaurant_id, pin_hash, updated_at)
  VALUES (p_user_id, v_rest, crypt(p_pin, gen_salt('bf')), now())
  ON CONFLICT (user_id) DO UPDATE SET pin_hash = excluded.pin_hash, updated_at = now();
  RETURN true;
END $$;

-- Usuarios con código asignado (solo ids)
CREATE OR REPLACE FUNCTION public.staff_pin_status(p_restaurant_id uuid)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT user_id FROM staff_pins
  WHERE restaurant_id = p_restaurant_id
    AND (p_restaurant_id = public.current_restaurant_id() OR public.is_super_admin());
$$;

-- Identificar al cajero por su código
CREATE OR REPLACE FUNCTION public.verify_staff_pin(p_restaurant_id uuid, p_pin text)
RETURNS TABLE(user_id uuid, display_name text, role text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (p_restaurant_id = public.current_restaurant_id() OR public.is_super_admin()) THEN
    RAISE EXCEPTION 'Sin permiso en este restaurante';
  END IF;
  RETURN QUERY
    SELECT sp.user_id, p.display_name, p.role
    FROM staff_pins sp JOIN profiles p ON p.id = sp.user_id
    WHERE sp.restaurant_id = p_restaurant_id AND sp.pin_hash = crypt(p_pin, sp.pin_hash)
    LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Código incorrecto'; END IF;
END $$;

GRANT EXECUTE ON FUNCTION public.set_staff_pin(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.staff_pin_status(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.verify_staff_pin(uuid, text) TO authenticated;
