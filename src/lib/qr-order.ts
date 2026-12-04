// ============================================================
// Precio de un pedido del menú QR, calculado en el servidor.
// El navegador solo dice QUÉ quiere (ids y cantidades); los precios,
// modificadores y propina salen de la base. Así nadie puede crear
// un pedido con precios alterados.
// ============================================================

export type QrCartLine = {
  id: string; // product_id o combo_id
  kind: "product" | "combo";
  quantity: number;
  modifier_ids?: string[];
  notes?: string | null;
};

export type PriceRow = { id: string; name: string; price: number; available?: boolean | null };
export type ModifierRow = PriceRow & { group_id: string };

export type PricedLine = {
  product_id: string | null;
  combo_id: string | null;
  product_name: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
  notes: string | null;
};

export const MAX_QR_LINES = 50;
export const MAX_QR_QTY = 99;
export const MAX_TIP_PCT = 25;

const round2 = (n: number) => Math.round(n * 100) / 100;

export class QrOrderError extends Error {}

/** Reglas de un grupo de opciones (igual que en el selector del menú). */
export type GroupRule = {
  id: string;
  name: string;
  required: boolean;
  /** Máximo de opciones a elegir; 0 o vacío = 1 */
  max_select: number | null;
  /** Opciones disponibles hoy: un grupo obligatorio sin ninguna no bloquea el pedido */
  available_count: number;
};

export function priceQrCart(input: {
  lines: QrCartLine[];
  products: PriceRow[];
  combos: PriceRow[];
  modifiers: ModifierRow[];
  /** pares "product_id:group_id" que asocian grupos de modificadores a productos */
  productGroups: Set<string>;
  tipPct: number;
  tipAllowed: boolean;
  /** Grupos de opciones por producto, para exigir las obligatorias y el máximo */
  groupsByProduct?: Map<string, GroupRule[]>;
}): { items: PricedLine[]; subtotal: number; tip: number; total: number } {
  const { lines } = input;
  if (!Array.isArray(lines) || lines.length === 0) throw new QrOrderError("El carrito está vacío");
  if (lines.length > MAX_QR_LINES) throw new QrOrderError("Demasiados productos en un pedido");

  const products = new Map(input.products.map((p) => [p.id, p]));
  const combos = new Map(input.combos.map((c) => [c.id, c]));
  const modifiers = new Map(input.modifiers.map((m) => [m.id, m]));

  const items: PricedLine[] = lines.map((l) => {
    const qty = Number(l.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QR_QTY) throw new QrOrderError("Cantidad no válida");
    const src = l.kind === "combo" ? combos.get(l.id) : products.get(l.id);
    if (!src || src.available === false) throw new QrOrderError("Un producto del carrito ya no está disponible. Actualiza el menú.");

    const modIds = [...new Set(l.modifier_ids ?? [])];
    if (l.kind === "combo" && modIds.length) throw new QrOrderError("Los combos no llevan modificadores");
    const mods = modIds.map((id) => {
      const m = modifiers.get(id);
      if (!m || m.available === false || !input.productGroups.has(`${l.id}:${m.group_id}`)) {
        throw new QrOrderError("Una opción elegida ya no está disponible. Actualiza el menú.");
      }
      return m;
    });

    // Opciones obligatorias (p. ej. el término de la carne) y máximo por grupo
    if (l.kind === "product") {
      for (const g of input.groupsByProduct?.get(l.id) ?? []) {
        const chosen = mods.filter((m) => m.group_id === g.id).length;
        if (g.required && g.available_count > 0 && chosen === 0) {
          throw new QrOrderError(`Elige "${g.name}" para ${src.name}`);
        }
        if (chosen > (Number(g.max_select) || 1)) {
          throw new QrOrderError(`En "${g.name}" puedes elegir hasta ${Number(g.max_select) || 1}`);
        }
      }
    }

    const unit = round2(Number(src.price) + mods.reduce((s, m) => s + Number(m.price || 0), 0));
    const note = [mods.map((m) => m.name).join(", "), (l.notes ?? "").trim().slice(0, 200)].filter(Boolean).join(" · ");
    return {
      product_id: l.kind === "combo" ? null : src.id,
      combo_id: l.kind === "combo" ? src.id : null,
      product_name: src.name,
      quantity: qty,
      unit_price: unit,
      subtotal: round2(unit * qty),
      notes: note || null,
    };
  });

  const subtotal = round2(items.reduce((s, i) => s + i.subtotal, 0));
  const pct = input.tipAllowed ? Math.min(Math.max(Number(input.tipPct) || 0, 0), MAX_TIP_PCT) : 0;
  const tip = round2(subtotal * (pct / 100));
  return { items, subtotal, tip, total: round2(subtotal + tip) };
}
