// Proveedor de base de datos:
//   NEXT_PUBLIC_DB_PROVIDER=sqlite   → base local (data/aurafood.db)
//   NEXT_PUBLIC_DB_PROVIDER=supabase → Supabase (comportamiento original)
// Si no se define, se usa Supabase solo cuando hay NEXT_PUBLIC_SUPABASE_URL.
export const DB_PROVIDER: "sqlite" | "supabase" =
  process.env.NEXT_PUBLIC_DB_PROVIDER === "supabase" ||
  (process.env.NEXT_PUBLIC_DB_PROVIDER !== "sqlite" && !!process.env.NEXT_PUBLIC_SUPABASE_URL)
    ? "supabase"
    : "sqlite";

export const isLocalDb = DB_PROVIDER === "sqlite";
