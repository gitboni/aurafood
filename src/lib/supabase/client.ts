import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isLocalDb } from "@/lib/localdb/mode";
import { createLocalBrowserClient } from "@/lib/localdb/client-shim";

export function createClient(): SupabaseClient {
  if (isLocalDb) {
    // Modo SQLite local: misma API, habla con /api/local/*
    return createLocalBrowserClient() as unknown as SupabaseClient;
  }
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
}
