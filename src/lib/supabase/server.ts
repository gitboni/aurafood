import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { isLocalDb } from "@/lib/localdb/mode";
import { createLocalServerClient } from "@/lib/localdb/server-shim";

export async function createClient(): Promise<SupabaseClient> {
  const cookieStore = await cookies();

  if (isLocalDb) {
    return createLocalServerClient({
      cookies: {
        get: (name) => cookieStore.get(name)?.value,
        set: (name, value, options) => {
          try {
            cookieStore.set(name, value, options);
          } catch {
            // Server Component: aquí no se pueden escribir cookies
          }
        },
      },
    }) as unknown as SupabaseClient;
  }

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // The `setAll` method is called from a Server Component where
            // cookies cannot be set. This can be safely ignored if the
            // middleware refreshes the session.
          }
        },
      },
    }
  );
}
