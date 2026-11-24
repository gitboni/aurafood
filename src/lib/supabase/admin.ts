import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isLocalDb } from "@/lib/localdb/mode";
import { createLocalServerClient } from "@/lib/localdb/server-shim";

// Cliente con SERVICE ROLE — bypasa RLS. SOLO usar en server actions /
// API routes, NUNCA en client components (expondría la llave maestra).
//
// Modo SQLite local: devuelve el cliente local sin restricciones.
// Modo Supabase: requiere SUPABASE_SERVICE_ROLE_KEY (Settings → API en
// Supabase → service_role secret). En Vercel: Project → Settings →
// Environment Variables.
export function createAdminClient(): SupabaseClient {
  if (isLocalDb) {
    return createLocalServerClient({ service: true }) as unknown as SupabaseClient;
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error(
      "Falta SUPABASE_SERVICE_ROLE_KEY o NEXT_PUBLIC_SUPABASE_URL en el entorno"
    );
  }
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
