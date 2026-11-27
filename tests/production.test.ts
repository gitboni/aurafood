import assert from "node:assert/strict";
import test from "node:test";
import {
  countVariance,
  foodCost,
  grossQty,
  orderConsumption,
  planProduction,
  purchaseToBase,
  recipeCost,
  weightedAverageCost,
} from "../src/lib/production.ts";

const ing = (id: string, cost: number, yieldPct = 100, stock = 0) => ({ id, name: id, cost_per_unit: cost, yield_pct: yieldPct, stock });

test("la merma aumenta la cantidad bruta a descontar", () => {
  // 200 g de papa pelada con 80 % de rendimiento = 250 g brutos
  assert.equal(grossQty(200, 80), 250);
  assert.equal(grossQty(150, 100), 150);
});

test("el costo de receta incluye el rendimiento", () => {
  const byId = new Map([["papa", ing("papa", 0.06, 80)], ["aceite", ing("aceite", 0.1)]]);
  // 250 g × 0.06 + 20 mL × 0.1 = 15 + 2 = 17
  assert.equal(recipeCost([{ ingredient_id: "papa", quantity: 200 }, { ingredient_id: "aceite", quantity: 20 }], byId), 17);
});

test("% de costo de alimentos y margen", () => {
  assert.deepEqual(foodCost(17, 150), { margin: 133, foodCostPct: 11.3, marginPct: 88.7 });
  assert.deepEqual(foodCost(10, 0), { margin: -10, foodCostPct: null, marginPct: null });
});

test("costo promedio ponderado en compras", () => {
  // 10 kg a $40 + 10 kg a $50 → $45
  assert.equal(weightedAverageCost(10, 40, 10, 50), 45);
  // sin stock: toma el costo de la compra
  assert.equal(weightedAverageCost(0, 40, 5, 60), 60);
});

test("compra en unidades de compra se convierte a la unidad base", () => {
  // 2 sacos de 25 000 g a $1 250 el saco → 50 000 g a $0.05/g
  assert.deepEqual(purchaseToBase(2, 1250, 25000), { qty: 50000, unitCost: 0.05 });
});

test("producir una preparación calcula consumo, costo y faltantes", () => {
  const byId = new Map([["tomate", ing("tomate", 0.02, 90, 900)], ["azucar", ing("azucar", 0.03, 100, 50)]]);
  // Un lote: 900 g netos de tomate (1 000 g brutos) + 100 g de azúcar → 2 000 mL de salsa
  const plan = planProduction(1, 2000, [{ ingredient_id: "tomate", quantity: 900 }, { ingredient_id: "azucar", quantity: 100 }], byId);
  assert.equal(plan.produced, 2000);
  assert.equal(plan.totalCost, 23); // 1000×0.02 + 100×0.03
  assert.equal(plan.unitCost, 0.0115);
  assert.equal(plan.feasible, false);
  assert.deepEqual(plan.consume.map((c) => [c.ingredient_id, c.qty, c.short]), [["tomate", 1000, 100], ["azucar", 100, 50]]);
});

test("los combos descuentan la receta de cada producto incluido", () => {
  const byId = new Map([["pan", ing("pan", 15)], ["papa", ing("papa", 0.06, 80)]]);
  const recipes = [
    { product_id: "burger", ingredient_id: "pan", quantity: 1 },
    { product_id: "papas", ingredient_id: "papa", quantity: 200 },
  ];
  const comboItems = [
    { combo_id: "combo1", product_id: "burger", quantity: 1 },
    { combo_id: "combo1", product_id: "papas", quantity: 1 },
  ];
  const out = orderConsumption(
    [{ product_id: null, combo_id: "combo1", quantity: 2 }, { product_id: "burger", quantity: 1 }],
    recipes, comboItems, byId
  );
  assert.equal(out.get("pan"), 3);
  assert.equal(out.get("papa"), 500);
});

test("conteo físico: diferencia en unidades y en dinero", () => {
  assert.deepEqual(countVariance(1000, 950, 0.06), { diff: -50, value: -3 });
});
