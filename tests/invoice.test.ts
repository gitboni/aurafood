import assert from "node:assert/strict";
import test from "node:test";
import { invoiceTitle, invoiceTotals, ncfNumber, toPrinterText } from "../src/lib/invoice.ts";

const itbis = { tax_enabled: true, tax_rate: 18, tax_label: "ITBIS", tax_inclusive: true };

test("ITBIS incluido: se desglosa del importe gravado", () => {
  const t = invoiceTotals({ total: 1050, subtotal: 1050, order_items: [{ quantity: 2 }, { quantity: 1 }, { quantity: 1 }] }, itbis);
  assert.equal(t.net, 889.83);
  assert.equal(t.tax, 160.17);
  assert.equal(t.net + t.tax, 1050);
  assert.equal(t.items, 4);
});

test("la propina no lleva ITBIS", () => {
  // 1000 gravado + 100 de propina = 1100 cobrado
  const t = invoiceTotals({ total: 1100, subtotal: 1000, tip: 100 }, itbis);
  assert.equal(t.taxable, 1000);
  assert.equal(t.tax, 152.54); // 1000 − 1000/1.18
  assert.equal(t.tip, 100);
});

test("descuento antes de impuestos", () => {
  const t = invoiceTotals({ total: 900, subtotal: 1000, discount_amount: 100, discount_percent: 10 }, itbis);
  assert.equal(t.taxable, 900);
  assert.equal(t.tax, 137.29);
});

test("ITBIS añadido: se toma lo realmente cobrado", () => {
  const t = invoiceTotals({ total: 1230, subtotal: 1000, tip: 50 }, { ...itbis, tax_inclusive: false });
  assert.equal(t.net, 1000);
  assert.equal(t.tax, 180);
});

test("sin impuesto configurado", () => {
  const t = invoiceTotals({ total: 500, subtotal: 500 }, { tax_enabled: false });
  assert.equal(t.tax, 0);
  assert.equal(t.taxEnabled, false);
});

test("título fiscal según el NCF", () => {
  assert.deepEqual(invoiceTitle({ ncf: "B0200000012", ncf_type: "B02" }), { title: "Factura de Consumo", fiscal: true });
  assert.deepEqual(invoiceTitle({ ncf: "B0100000001" }), { title: "Factura de Crédito Fiscal", fiscal: true });
  assert.deepEqual(invoiceTitle({ ncf: null }), { title: "Comprobante de Venta", fiscal: false });
  assert.equal(ncfNumber("B0200000012", "B02"), 12);
});

test("texto apto para impresora térmica", () => {
  assert.equal(toPrinterText("¡Gracias! Crédito Fiscal · Año"), "!Gracias! Credito Fiscal - Ano");
});
