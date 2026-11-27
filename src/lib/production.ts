// ============================================================
// Cálculos de producción: rendimientos, costos de receta, costo
// promedio ponderado, preparaciones y conteo físico.
//
// Módulo puro (sin base de datos ni React) para poder probarlo
// con `npm test` y reutilizarlo en el servidor y en el navegador.
//
// Convenciones:
//   • Las recetas guardan cantidades NETAS (lo que va al plato).
//   • yield_pct es el % aprovechable de lo comprado (100 = sin merma).
//   • El stock y el costo de un insumo están en su unidad base (`unit`).
// ============================================================

/** Insumo mínimo que necesitan los cálculos. */
export type CostIngredient = {
  id: string;
  cost_per_unit: number;
  yield_pct?: number | null;
};

export type RecipeLine = { ingredient_id: string; quantity: number };

const round = (n: number, d = 4) => {
  const f = 10 ** d;
  return Math.round(n * f) / f;
};

/** Rendimiento válido entre 1 y 100 (por defecto 100 %). */
export function yieldOf(ing: { yield_pct?: number | null } | undefined): number {
  const y = Number(ing?.yield_pct);
  if (!Number.isFinite(y) || y <= 0) return 100;
  return Math.min(100, Math.max(1, y));
}

/** Cantidad bruta a descontar del stock para obtener `net` utilizable. */
export function grossQty(net: number, yieldPct: number): number {
  return round(Number(net) / (yieldOf({ yield_pct: yieldPct }) / 100));
}

/** Costo de una línea de receta, ya incluida la merma. */
export function lineCost(line: RecipeLine, ing: CostIngredient | undefined): number {
  if (!ing) return 0;
  return round(grossQty(line.quantity, yieldOf(ing)) * (Number(ing.cost_per_unit) || 0));
}

/** Costo total de una receta (por unidad vendida o por lote). */
export function recipeCost(lines: RecipeLine[], byId: Map<string, CostIngredient>): number {
  return round(lines.reduce((s, l) => s + lineCost(l, byId.get(l.ingredient_id)), 0), 2);
}

/** % de costo de alimentos y margen respecto al precio de venta. */
export function foodCost(cost: number, price: number) {
  const p = Number(price) || 0;
  const c = Number(cost) || 0;
  return {
    margin: round(p - c, 2),
    foodCostPct: p > 0 ? round((c / p) * 100, 1) : null,
    marginPct: p > 0 ? round(((p - c) / p) * 100, 1) : null,
  };
}

/**
 * Costo promedio ponderado tras una entrada de mercancía.
 * Si el stock actual es negativo o cero, el costo pasa a ser el de la compra.
 */
export function weightedAverageCost(stock: number, currentCost: number, inQty: number, inUnitCost: number): number {
  const s = Math.max(0, Number(stock) || 0);
  const q = Math.max(0, Number(inQty) || 0);
  if (q === 0) return round(Number(currentCost) || 0);
  if (s === 0) return round(Number(inUnitCost) || 0);
  return round((s * (Number(currentCost) || 0) + q * (Number(inUnitCost) || 0)) / (s + q));
}

/** Convierte una compra en unidades de compra (saco, caja…) a la unidad base. */
export function purchaseToBase(qtyInPurchaseUnits: number, costPerPurchaseUnit: number, factor: number | null | undefined) {
  const f = Number(factor) > 0 ? Number(factor) : 1;
  return {
    qty: round(Number(qtyInPurchaseUnits) * f),
    unitCost: round((Number(costPerPurchaseUnit) || 0) / f),
  };
}

/**
 * Producción de una preparación (sub-receta).
 * `components` son las cantidades netas por LOTE; `batchYield` es cuánto
 * produce un lote, en la unidad base de la preparación.
 */
export function planProduction(
  batches: number,
  batchYield: number,
  components: RecipeLine[],
  byId: Map<string, CostIngredient & { stock?: number; name?: string }>
) {
  const n = Math.max(0, Number(batches) || 0);
  const consume = components.map((c) => {
    const ing = byId.get(c.ingredient_id);
    const qty = round(grossQty(c.quantity, yieldOf(ing)) * n);
    const available = Number(ing?.stock ?? 0);
    return { ingredient_id: c.ingredient_id, name: ing?.name ?? "?", qty, available, short: round(Math.max(0, qty - available)) };
  });
  const produced = round((Number(batchYield) || 0) * n);
  const totalCost = round(recipeCost(components, byId) * n, 2);
  return {
    consume,
    produced,
    totalCost,
    unitCost: produced > 0 ? round(totalCost / produced) : 0,
    feasible: consume.every((c) => c.short === 0),
  };
}

/** Diferencia de un conteo físico frente al stock teórico. */
export function countVariance(theoretical: number, counted: number, unitCost: number) {
  const diff = round((Number(counted) || 0) - (Number(theoretical) || 0));
  return { diff, value: round(diff * (Number(unitCost) || 0), 2) };
}

/**
 * Consumo de inventario de una orden.
 * - Productos: su receta.
 * - Combos: la receta de cada producto incluido × cantidad.
 * Devuelve la cantidad BRUTA por insumo (ya aplicada la merma).
 */
export function orderConsumption(
  lines: { product_id: string | null; combo_id?: string | null; quantity: number }[],
  recipes: { product_id: string; ingredient_id: string; quantity: number }[],
  comboItems: { combo_id: string; product_id: string; quantity: number }[],
  byId: Map<string, CostIngredient>
): Map<string, number> {
  const units = new Map<string, number>(); // product_id → unidades vendidas
  for (const l of lines) {
    const q = Number(l.quantity) || 0;
    if (l.product_id) units.set(l.product_id, (units.get(l.product_id) ?? 0) + q);
    else if (l.combo_id) {
      for (const ci of comboItems.filter((c) => c.combo_id === l.combo_id)) {
        units.set(ci.product_id, (units.get(ci.product_id) ?? 0) + q * (Number(ci.quantity) || 1));
      }
    }
  }
  const out = new Map<string, number>();
  for (const [productId, sold] of units) {
    for (const r of recipes.filter((x) => x.product_id === productId)) {
      const gross = grossQty(r.quantity, yieldOf(byId.get(r.ingredient_id))) * sold;
      out.set(r.ingredient_id, round((out.get(r.ingredient_id) ?? 0) + gross));
    }
  }
  return out;
}
