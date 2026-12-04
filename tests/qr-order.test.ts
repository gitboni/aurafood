import assert from "node:assert/strict";
import test from "node:test";
import { priceQrCart, QrOrderError } from "../src/lib/qr-order.ts";

const base = {
  products: [
    { id: "p1", name: "Mofongo", price: 450, available: true },
    { id: "p2", name: "Jugo", price: 120, available: true },
    { id: "p3", name: "Agotado", price: 99, available: false },
  ],
  combos: [{ id: "c1", name: "Combo familiar", price: 1200, available: true }],
  modifiers: [
    { id: "m1", name: "Extra queso", price: 75, group_id: "g1", available: true },
    { id: "m2", name: "Sin cebolla", price: 0, group_id: "g1", available: true },
    { id: "m9", name: "De otro producto", price: 500, group_id: "g9", available: true },
  ],
  productGroups: new Set(["p1:g1"]),
  tipPct: 0,
  tipAllowed: false,
};

test("usa los precios de la base, no los del navegador", () => {
  const r = priceQrCart({
    ...base,
    lines: [
      { id: "p1", kind: "product", quantity: 2, modifier_ids: ["m1", "m2"], notes: "bien cocido" },
      { id: "c1", kind: "combo", quantity: 1 },
    ],
  });
  assert.equal(r.items[0].unit_price, 525);
  assert.equal(r.items[0].subtotal, 1050);
  assert.equal(r.items[0].notes, "Extra queso, Sin cebolla · bien cocido");
  assert.equal(r.items[1].combo_id, "c1");
  assert.equal(r.items[1].product_id, null);
  assert.equal(r.subtotal, 2250);
  assert.equal(r.total, 2250);
});

test("propina solo si el restaurante la permite y con tope", () => {
  const lines = [{ id: "p2", kind: "product" as const, quantity: 1 }];
  assert.equal(priceQrCart({ ...base, lines, tipPct: 10 }).tip, 0);
  assert.equal(priceQrCart({ ...base, lines, tipPct: 10, tipAllowed: true }).total, 132);
  assert.equal(priceQrCart({ ...base, lines, tipPct: 90, tipAllowed: true }).tip, 30);
  assert.equal(priceQrCart({ ...base, lines, tipPct: -50, tipAllowed: true }).tip, 0);
});

test("exige opciones obligatorias y respeta el máximo por grupo", () => {
  const groupsByProduct = new Map([["p1", [{ id: "g1", name: "Término", required: true, max_select: 1, available_count: 2 }]]]);
  const run = (modifier_ids: string[]) => () =>
    priceQrCart({ ...base, groupsByProduct, lines: [{ id: "p1", kind: "product", quantity: 1, modifier_ids }] });
  assert.throws(run([]), /Elige "Término"/);
  assert.throws(run(["m1", "m2"]), /hasta 1/);
  assert.doesNotThrow(run(["m1"]));
  // obligatorio pero sin opciones disponibles hoy: no bloquea
  const empty = new Map([["p1", [{ id: "g1", name: "Término", required: true, max_select: 1, available_count: 0 }]]]);
  assert.doesNotThrow(() => priceQrCart({ ...base, groupsByProduct: empty, lines: [{ id: "p1", kind: "product", quantity: 1 }] }));
});

test("rechaza productos, cantidades y modificadores no válidos", () => {
  const bad = (lines: Parameters<typeof priceQrCart>[0]["lines"]) => () => priceQrCart({ ...base, lines });
  assert.throws(bad([]), QrOrderError);
  assert.throws(bad([{ id: "p3", kind: "product", quantity: 1 }]), QrOrderError);
  assert.throws(bad([{ id: "nope", kind: "product", quantity: 1 }]), QrOrderError);
  assert.throws(bad([{ id: "p1", kind: "product", quantity: 0 }]), QrOrderError);
  assert.throws(bad([{ id: "p1", kind: "product", quantity: 1.5 }]), QrOrderError);
  assert.throws(bad([{ id: "p1", kind: "product", quantity: -3 }]), QrOrderError);
  // modificador de un grupo que no pertenece al producto
  assert.throws(bad([{ id: "p1", kind: "product", quantity: 1, modifier_ids: ["m9"] }]), QrOrderError);
  // un combo usado como producto
  assert.throws(bad([{ id: "c1", kind: "product", quantity: 1 }]), QrOrderError);
});
