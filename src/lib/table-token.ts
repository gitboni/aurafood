// Mesa a partir del código de su QR (solo servidor).
// El QR de cada mesa lleva ?t=<código>; el nombre de la mesa sale de la
// base, así que un cliente no puede pedir "a nombre" de otra mesa
// cambiando el enlace.
import type { SupabaseClient } from "@supabase/supabase-js";

export const TOKEN_RE = /^[a-f0-9]{8,32}$/;

export async function tableFromToken(db: SupabaseClient, restaurantId: string, token: string) {
  if (!TOKEN_RE.test(token)) return null;
  const { data } = await db
    .from("floor_tables")
    .select("id, name, active")
    .eq("restaurant_id", restaurantId)
    .eq("qr_token", token)
    .maybeSingle();
  if (!data || data.active === false) return null;
  return { id: String(data.id), name: String(data.name) };
}

/** ¿El restaurante exige escanear el QR de la mesa para pedir y llamar? */
export async function requiresTableQr(db: SupabaseClient, restaurantId: string): Promise<boolean> {
  const { data } = await db.from("settings").select("qr_require_table").eq("restaurant_id", restaurantId).maybeSingle();
  return !!data?.qr_require_table;
}

/**
 * Mesa que vale para un pedido o una llamada:
 *  • con código de QR válido → la mesa de ese código;
 *  • código inválido → error;
 *  • sin código → el texto que escribió el cliente, salvo que el
 *    restaurante exija QR de mesa.
 */
export async function resolveTable(
  db: SupabaseClient,
  restaurantId: string,
  token: unknown,
  typed: unknown
): Promise<{ ok: true; table: string | null } | { ok: false; error: string }> {
  const t = typeof token === "string" ? token.trim().toLowerCase() : "";
  if (t) {
    const row = await tableFromToken(db, restaurantId, t);
    if (!row) return { ok: false, error: "El QR de esta mesa ya no es válido. Pide ayuda al personal." };
    return { ok: true, table: row.name };
  }
  if (await requiresTableQr(db, restaurantId)) {
    return { ok: false, error: "Escanea el código QR que está en tu mesa." };
  }
  const free = typeof typed === "string" ? typed.trim().slice(0, 20) : "";
  return { ok: true, table: free || null };
}
