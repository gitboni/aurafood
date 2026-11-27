import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { orderConsumption, type CostIngredient } from "@/lib/production";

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

  // select("*") para tolerar bases de Supabase que aún no tengan combo_id
  const { data: items } = await supabase
    .from("order_items")
    .select("*")
    .eq("order_id", orderId);
  const lines = (items ?? []) as { product_id: string | null; combo_id?: string | null; quantity: number }[];
  if (!lines.length) return NextResponse.json({ ok: true, lowStock: [] });

  // Los combos descuentan la receta de cada producto que incluyen
  const comboIds = [...new Set(lines.map((l) => l.combo_id).filter(Boolean) as string[])];
  const { data: comboItems } = comboIds.length
    ? await supabase.from("combo_items").select("combo_id, product_id, quantity").in("combo_id", comboIds)
    : { data: [] as { combo_id: string; product_id: string; quantity: number }[] };

  const productIds = [...new Set([
    ...lines.map((l) => l.product_id).filter(Boolean) as string[],
    ...(comboItems ?? []).map((c) => c.product_id),
  ])];
  if (!productIds.length) return NextResponse.json({ ok: true, lowStock: [] });

  const { data: recipes } = await supabase
    .from("product_recipes")
    .select("product_id, ingredient_id, quantity")
    .eq("restaurant_id", order.restaurant_id)
    .in("product_id", productIds);

  if (!recipes?.length) return NextResponse.json({ ok: true, lowStock: [] });

  // Rendimiento de cada insumo: se descuenta la cantidad BRUTA (con merma)
  const ingIds = [...new Set(recipes.map((r) => r.ingredient_id))];
  const { data: ingRows } = await supabase
    .from("ingredients")
    .select("*")
    .eq("restaurant_id", order.restaurant_id)
    .in("id", ingIds);
  const byId = new Map((ingRows ?? []).map((i) => [i.id as string, i as CostIngredient]));

  const consumption = Object.fromEntries(
    orderConsumption(lines, recipes, comboItems ?? [], byId)
  ) as Record<string, number>;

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
      // Sin recortar a 0: un stock negativo indica que se vendió sin existencias
      // registradas y debe aparecer en el conteo físico para que todo cuadre.
      await supabase
        .from("ingredients")
        .update({ stock: Math.round((Number(ing.stock) - qty) * 1000) / 1000 })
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
