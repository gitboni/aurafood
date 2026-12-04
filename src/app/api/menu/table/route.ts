import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { requiresTableQr, tableFromToken } from "@/lib/table-token";

// El menú pregunta qué mesa corresponde al código de su QR (?t=...).
// Solo devuelve el nombre de la mesa; el código no se puede adivinar
// y se limita la frecuencia para que no se puedan probar códigos.
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const restaurantId = sp.get("r") ?? "";
  const token = (sp.get("t") ?? "").trim().toLowerCase();
  if (!restaurantId) return NextResponse.json({ error: "Falta el restaurante" }, { status: 400 });
  if (rateLimit(`table-lookup:${clientIp(request.headers)}`, 30, 60_000)) {
    return NextResponse.json({ error: "Demasiadas consultas" }, { status: 429 });
  }
  const db = createAdminClient();
  const required = await requiresTableQr(db, restaurantId);
  if (!token) return NextResponse.json({ table: null, required });
  const t = await tableFromToken(db, restaurantId, token);
  if (!t) return NextResponse.json({ table: null, required, invalid: true });
  return NextResponse.json({ table: t.name, required });
}
