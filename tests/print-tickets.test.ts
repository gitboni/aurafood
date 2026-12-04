import assert from "node:assert/strict";
import test from "node:test";
import { buildKitchenTicket, buildReceiptTicket, buildTestTicket, ticketToText } from "../src/lib/print/tickets.ts";

const order = {
  id: "o1", order_number: 27, customer_name: "Ana", customer_table: "9", customer_phone: null,
  status: "pending", total: 1214, subtotal: 1214, discount_percent: 0, discount_amount: 0, tip: 0,
  payment_method: "cash", order_type: "dine_in", notes: "Sin hielo", cancel_reason: null, cancelled_by: null,
  source: "qr", location_id: null, shift_id: null, ncf: "B0200000019", ncf_type: "B02", ncf_issued_at: null,
  customer_rnc: null, customer_razon_social: null, customer_doc_type: null,
  created_at: "2026-11-27T21:44:00Z", updated_at: "2026-11-27T21:44:00Z",
  order_items: [
    { id: "i1", order_id: "o1", product_id: "p1", product_name: "Hamburguesa doble", quantity: 2, unit_price: 480, subtotal: 960, notes: "Medio · sin cebolla" },
    { id: "i2", order_id: "o1", product_id: "", combo_id: "c1", product_name: "Combo postre", quantity: 1, unit_price: 254, subtotal: 254, notes: null },
  ],
} as never;

test("comanda: mesa, combos desglosados, opciones y nota, sin precios", () => {
  const txt = ticketToText(buildKitchenTicket(order, {
    paper: 80, station: "Cocina",
    comboContents: { c1: [{ name: "Brownie con helado", quantity: 1 }, { name: "Jugo natural", quantity: 1 }] },
  }));
  assert.match(txt, /COCINA/);
  assert.match(txt, /#0027/);
  assert.match(txt, /MESA 9/);
  assert.match(txt, /2x Hamburguesa doble/);
  assert.match(txt, /> Medio - sin cebolla/);
  assert.match(txt, /- 1x Brownie con helado/);
  assert.match(txt, /- 1x Jugo natural/);
  assert.match(txt, /NOTA: Sin hielo/);
  assert.doesNotMatch(txt, /\$/);
});

test("comanda por estación solo lleva sus líneas", () => {
  const items = [(order as { order_items: unknown[] }).order_items[1]] as never;
  const txt = ticketToText(buildKitchenTicket(order, { station: "Bar", items }));
  assert.match(txt, /BAR/);
  assert.doesNotMatch(txt, /Hamburguesa/);
});

test("factura 80 mm: líneas de 48 columnas, NCF y cambio", () => {
  const txt = ticketToText(buildReceiptTicket(order, { restaurant_name: "El Buen Comer", tax_enabled: true, tax_rate: 18, tax_inclusive: true }, {
    paper: 80, paymentMethod: "cash", amountPaid: 1300,
  }));
  assert.match(txt, /NCF B0200000019/);
  assert.match(txt, /Cambio\s+\$86\.00/);
  const widest = Math.max(...txt.split("\n").map((l) => l.length));
  assert.ok(widest <= 48, `línea de ${widest} columnas`);
});

test("la prueba respeta el ancho de 58 mm", () => {
  const txt = ticketToText(buildTestTicket("Caja", 58));
  assert.ok(txt.includes("01234567890123456789012345678901\n"));
});
