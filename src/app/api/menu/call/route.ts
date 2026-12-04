import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { resolveTable } from "@/lib/table-token";

// Llamada desde la mesa (menú QR): "Llamar al mesero" o "Pedir la cuenta".
// El cliente anónimo no escribe en la base: pasa por aquí, que valida,
// evita duplicados (si ya hay una llamada abierta de esa mesa, la devuelve)
// y limita la frecuencia por teléfono.
const KINDS = new Set(["waiter", "bill"]);
const recent = new Map<string, number>();
const MIN_GAP_MS = 20_000;

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    restaurant_id?: string; table?: string; table_token?: string | null; kind?: string; order_id?: string | null;
  } | null;
  const restaurantId = typeof body?.restaurant_id === "string" ? body.restaurant_id : "";
  const kind = typeof body?.kind === "string" && KINDS.has(body.kind) ? body.kind : "";
  if (!restaurantId || !kind) return NextResponse.json({ error: "Llamada incompleta" }, { status: 400 });

  let supabase;
  try {
    supabase = createAdminClient();
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }

  const { data: rest } = await supabase.from("restaurants").select("id").eq("id", restaurantId).maybeSingle();
  if (!rest) return NextResponse.json({ error: "Restaurante no encontrado" }, { status: 404 });

  // Mesa del código del QR (no falsificable) o la escrita, si el restaurante lo permite
  const resolved = await resolveTable(supabase, restaurantId, body?.table_token, body?.table);
  if (!resolved.ok) return NextResponse.json({ error: resolved.error }, { status: 400 });
  const table = resolved.table ?? "";
  if (!table) return NextResponse.json({ error: "Indica tu mesa para que te encuentren" }, { status: 400 });

  const ip = clientIp(request.headers);
  // Por mesa y tipo: se puede llamar al mesero y enseguida pedir la cuenta
  const key = `${ip}:${restaurantId}:${table}:${kind}`;
  const last = recent.get(key) ?? 0;
  if (Date.now() - last < MIN_GAP_MS) {
    return NextResponse.json({ error: "Ya avisamos al personal. Espera un momento." }, { status: 429 });
  }
  // Y un tope general por teléfono: 10 llamadas cada 10 min
  if (rateLimit(`call:${ip}:${restaurantId}`, 10, 10 * 60_000)) {
    return NextResponse.json({ error: "Ya avisamos al personal varias veces. Enseguida te atienden." }, { status: 429 });
  }

  // Ya hay una llamada igual sin atender: no se duplica
  const { data: open } = await supabase
    .from("service_calls")
    .select("id, kind, table_label, created_at")
    .eq("restaurant_id", restaurantId)
    .eq("table_label", table)
    .eq("kind", kind)
    .eq("status", "open")
    .limit(1);
  if (open?.length) return NextResponse.json({ call: open[0], already: true });

  let orderId: string | null = null;
  if (typeof body?.order_id === "string" && body.order_id) {
    const { data: o } = await supabase.from("orders").select("id").eq("id", body.order_id).eq("restaurant_id", restaurantId).maybeSingle();
    orderId = o?.id ?? null;
  }

  const { data: call, error } = await supabase
    .from("service_calls")
    .insert({ restaurant_id: restaurantId, table_label: table, kind, order_id: orderId, status: "open" })
    .select("id, kind, table_label, created_at")
    .single();
  if (error || !call) {
    return NextResponse.json({ error: error?.message ?? "No se pudo avisar" }, { status: 500 });
  }
  recent.set(key, Date.now());
  if (recent.size > 5000) recent.clear();
  return NextResponse.json({ call });
}
