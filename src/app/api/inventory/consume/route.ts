import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

// Descuenta inventario de una orden según las recetas.
//
// Corrección de seguridad: antes esta ruta aceptaba la lista de
// productos del cuerpo de la petición, sin autenticación y con la
// service role, así que cualquiera podía vaciar el stock de cualquier
// restaurante. Ahora:
//   • solo se usa order_id; los productos se leen de order_items
//   • el restaurante sale de la propia orden
//   • es idempotente: una orden solo descuenta inventario una vez
// También se corrige que stock_movements se insertaba sin
// restaurant_id (fallaba en silencio por el NOT NULL del SaaS).
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { order_id?: string };
  const orderId = typeof body.order_id === "string" ? body.order_id : "";
  if (!orderId) return NextResponse.json({ ok: false, error: "Falta order_id" }, { status: 400 });

  let supabase;
  try {
    supabase = createAdminClient();
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }

  const { data: order } = await supabase
    .from("orders")
    .select("id, restaurant_id, status")
    .eq("id", orderId)
    .maybeSingle();
  if (!order) return NextResponse.json({ ok: false, error: "Orden no encontrada" }, { status: 404 });
  if (order.status === "cancelled") return NextResponse.json({ ok: true, lowStock: [] });

  const { data: already } = await supabase
    .from("stock_movements")
    .select("id")
    .eq("reference_id", orderId)
    .eq("type", "sale")
    .limit(1);
  if (already?.length) return NextResponse.json({ ok: true, alreadyConsumed: true, lowStock: [] });

  const { data: items } = await supabase
    .from("order_items")
    .select("product_id, quantity")
    .eq("order_id", orderId);
  const lines = (items ?? []).filter((i) => i.product_id);
  if (!lines.length) return NextResponse.json({ ok: true, lowStock: [] });

  const productIds = [...new Set(lines.map((i) => i.product_id as string))];
  const { data: recipes } = await supabase
    .from("product_recipes")
    .select("product_id, ingredient_id, quantity")
    .eq("restaurant_id", order.restaurant_id)
    .in("product_id", productIds);

  if (!recipes?.length) return NextResponse.json({ ok: true, lowStock: [] });

  const consumption: Record<string, number> = {};
  for (const item of lines) {
    for (const r of recipes.filter((r) => r.product_id === item.product_id)) {
      consumption[r.ingredient_id] =
        (consumption[r.ingredient_id] ?? 0) + Number(r.quantity) * Number(item.quantity);
    }
  }

  const movements = Object.entries(consumption).map(([ingredient_id, qty]) => ({
    restaurant_id: order.restaurant_id,
    ingredient_id,
    type: "sale" as const,
    quantity: -qty,
    reference_id: orderId,
    notes: null,
  }));
  await supabase.from("stock_movements").insert(movements);

  for (const [ingredient_id, qty] of Object.entries(consumption)) {
    const { data: ing } = await supabase
      .from("ingredients")
      .select("stock")
      .eq("id", ingredient_id)
      .eq("restaurant_id", order.restaurant_id)
      .single();

    if (ing) {
      await supabase
        .from("ingredients")
        .update({ stock: Math.max(0, Number(ing.stock) - qty) })
        .eq("id", ingredient_id)
        .eq("restaurant_id", order.restaurant_id);
    }
  }

  const affectedIds = Object.keys(consumption);
  const { data: affected } = await supabase
    .from("ingredients")
    .select("id, name, unit, stock, min_stock")
    .in("id", affectedIds)
    .gt("min_stock", 0);

  const lowStock = (affected ?? []).filter(
    (i) => Number(i.stock) <= Number(i.min_stock)
  );

  return NextResponse.json({ ok: true, consumed: consumption, lowStock });
}
