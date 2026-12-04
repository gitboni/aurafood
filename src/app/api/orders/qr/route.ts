import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { priceQrCart, QrOrderError, type GroupRule, type QrCartLine } from "@/lib/qr-order";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { resolveTable } from "@/lib/table-token";
import { printKitchen } from "@/lib/print/service";

// Crea un pedido del menú QR. Antes el navegador insertaba la orden con el
// subtotal y los precios que él mismo calculaba, así que se podían alterar.
// Ahora el navegador solo envía ids y cantidades y aquí se calculan precios,
// modificadores y propina con los datos de la base.
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    restaurant_id?: string;
    customer_name?: string | null;
    customer_phone?: string | null;
    customer_table?: string | null;
    table_token?: string | null;
    notes?: string | null;
    tip_pct?: number;
    items?: QrCartLine[];
  } | null;
  const restaurantId = typeof body?.restaurant_id === "string" ? body.restaurant_id : "";
  if (!restaurantId || !Array.isArray(body?.items)) {
    return NextResponse.json({ error: "Pedido incompleto" }, { status: 400 });
  }

  let supabase;
  try {
    supabase = createAdminClient();
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }

  const { data: rest } = await supabase.from("restaurants").select("id").eq("id", restaurantId).maybeSingle();
  if (!rest) return NextResponse.json({ error: "Restaurante no encontrado" }, { status: 404 });

  const { data: settings } = await supabase
    .from("settings")
    .select("enable_qr_ordering, enable_qr_tip")
    .eq("restaurant_id", restaurantId)
    .maybeSingle();
  if (settings && settings.enable_qr_ordering === false) {
    return NextResponse.json({ error: "Este restaurante no acepta pedidos por QR ahora" }, { status: 403 });
  }

  // Mesa: la del código del QR (no se puede falsificar) o la escrita, si se permite
  const tableRes = await resolveTable(supabase, restaurantId, body!.table_token, body!.customer_table);
  if (!tableRes.ok) return NextResponse.json({ error: tableRes.error }, { status: 400 });

  const lines = body!.items!.map((l) => ({
    id: String(l?.id ?? ""),
    kind: l?.kind === "combo" ? "combo" as const : "product" as const,
    quantity: Number(l?.quantity),
    modifier_ids: Array.isArray(l?.modifier_ids) ? l.modifier_ids.map(String) : [],
    notes: typeof l?.notes === "string" ? l.notes : null,
  }));
  const productIds = [...new Set(lines.filter((l) => l.kind === "product").map((l) => l.id))];
  const comboIds = [...new Set(lines.filter((l) => l.kind === "combo").map((l) => l.id))];
  const modifierIds = [...new Set(lines.flatMap((l) => l.modifier_ids))];

  const [prodRes, comboRes, modRes, pmgRes] = await Promise.all([
    productIds.length
      ? supabase.from("products").select("id, name, price, available").eq("restaurant_id", restaurantId).in("id", productIds)
      : Promise.resolve({ data: [] }),
    comboIds.length
      ? supabase.from("combos").select("id, name, price, available").eq("restaurant_id", restaurantId).in("id", comboIds)
      : Promise.resolve({ data: [] }),
    modifierIds.length
      ? supabase.from("modifiers").select("id, name, price, available, group_id").eq("restaurant_id", restaurantId).in("id", modifierIds)
      : Promise.resolve({ data: [] }),
    productIds.length
      ? supabase.from("product_modifier_groups").select("product_id, group_id").eq("restaurant_id", restaurantId).in("product_id", productIds)
      : Promise.resolve({ data: [] }),
  ]);

  // Reglas de los grupos de opciones de estos productos (obligatorio, máximo)
  const pmg = (pmgRes.data ?? []) as { product_id: string; group_id: string }[];
  const groupIds = [...new Set(pmg.map((r) => r.group_id))];
  const { data: groupRows } = groupIds.length
    ? await supabase.from("modifier_groups").select("id, name, required, max_select, modifiers(id, available)").in("id", groupIds)
    : { data: [] as { id: string; name: string; required: boolean; max_select: number | null; modifiers: { id: string; available: boolean }[] }[] };
  const ruleById = new Map((groupRows ?? []).map((g) => [g.id as string, {
    id: g.id as string,
    name: String(g.name),
    required: !!g.required,
    max_select: g.max_select as number | null,
    available_count: ((g.modifiers ?? []) as { available: boolean }[]).filter((m) => m.available !== false).length,
  }]));
  const groupsByProduct = new Map<string, GroupRule[]>();
  for (const r of pmg) {
    const rule = ruleById.get(r.group_id);
    if (rule) (groupsByProduct.get(r.product_id) ?? groupsByProduct.set(r.product_id, []).get(r.product_id)!).push(rule);
  }

  let priced;
  try {
    priced = priceQrCart({
      lines,
      products: (prodRes.data ?? []) as { id: string; name: string; price: number; available: boolean }[],
      combos: (comboRes.data ?? []) as { id: string; name: string; price: number; available: boolean }[],
      modifiers: (modRes.data ?? []) as { id: string; name: string; price: number; available: boolean; group_id: string }[],
      productGroups: new Set(pmg.map((r) => `${r.product_id}:${r.group_id}`)),
      tipPct: Number(body!.tip_pct ?? 0),
      tipAllowed: !!settings?.enable_qr_tip,
      groupsByProduct,
    });
  } catch (e) {
    if (e instanceof QrOrderError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }

  // Freno a pedidos basura: 6 pedidos válidos cada 10 min por teléfono (IP) y restaurante.
  // Se cuenta aquí, después de validar, para no castigar a quien corrige un error.
  const wait = rateLimit(`qr-order:${clientIp(request.headers)}:${restaurantId}`, 6, 10 * 60_000);
  if (wait) {
    return NextResponse.json({ error: `Hiciste muchos pedidos seguidos. Espera ${Math.ceil(wait / 60)} min o pide ayuda al personal.` }, { status: 429 });
  }

  const clip = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
  const { data: order, error: orderError } = await supabase
    .from("orders")
    .insert({
      restaurant_id: restaurantId,
      customer_name: clip(body!.customer_name, 80),
      customer_phone: clip(String(body!.customer_phone ?? "").replace(/\D/g, ""), 20),
      customer_table: tableRes.table,
      notes: clip(body!.notes, 500),
      status: "pending",
      subtotal: priced.subtotal,
      tip: priced.tip,
      total: priced.total,
      source: "qr",
    })
    .select("id, order_number, subtotal, tip, total")
    .single();
  if (orderError || !order) {
    return NextResponse.json({ error: orderError?.message ?? "No se pudo crear el pedido" }, { status: 500 });
  }

  const { error: itemsError } = await supabase
    .from("order_items")
    .insert(priced.items.map((i) => ({ ...i, restaurant_id: restaurantId, order_id: order.id })));
  if (itemsError) {
    await supabase.from("orders").delete().eq("id", order.id);
    return NextResponse.json({ error: itemsError.message }, { status: 500 });
  }

  // Comanda a las impresoras de red de cocina/bar (sin hacer esperar al cliente)
  void printKitchen(supabase, order.id).catch(() => {});

  return NextResponse.json({ order });
}
