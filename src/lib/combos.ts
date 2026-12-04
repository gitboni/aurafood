import type { Combo, ComboItem, Product } from "@/lib/types";

export type ComboFull = Combo & { combo_items: ComboItem[] };

/** Categoría virtual con la que el POS agrupa los combos. */
export const COMBO_CATEGORY = "__combos";

// Un combo se mete al carrito como un "producto sintético" (su id es el id
// real del combo). Al guardar la orden se detecta por el id y se escribe como
// combo_id en order_items, así el inventario descuenta la receta de cada
// producto incluido.
export function comboAsProduct(c: ComboFull): Product {
  return {
    id: c.id,
    category_id: COMBO_CATEGORY,
    name: c.name,
    description: c.description ?? null,
    price: Number(c.price),
    cost: 0,
    image_url: c.image_url ?? null,
    available: true,
    featured: !!c.featured,
    sort_order: c.sort_order ?? 0,
    stock: null,
    track_stock: false,
    created_at: c.created_at ?? new Date().toISOString(),
  };
}

/** "2× Hamburguesa, 1× Papas" para mostrar qué incluye. */
export function comboContents(c: ComboFull): string {
  return (c.combo_items ?? []).map((i) => `${i.quantity}× ${i.product_name}`).join(", ");
}
