import assert from "node:assert/strict";
import test from "node:test";
import { cashVerdict, countTotal, dayReport, expectedCash, localDayBounds } from "../src/lib/cash.ts";
import { summarizeShift } from "../src/lib/shift-summary.ts";

test("conteo por billetes y monedas", () => {
  // 2×1000 + 3×500 + 4×100 + 7×25 + 3×1 = 4078
  assert.equal(countTotal({ "1000": 2, "500": 3, "100": 4, "25": 7, "1": 3 }), 4078);
  assert.equal(countTotal({ "2000": -1, "50": 2.9 }), 100); // ignora negativos y fracciones
});

test("efectivo esperado y veredicto del cuadre", () => {
  const exp = expectedCash({ opening: 1000, cashSales: 3500, cashRefunds: 150, cashIn: 200, cashOut: 450 });
  assert.equal(exp, 4100);
  assert.deepEqual(cashVerdict(4100 - exp), { kind: "ok", label: "Cuadra" });
  assert.deepEqual(cashVerdict(-20), { kind: "short", label: "Faltante" });
  assert.deepEqual(cashVerdict(5), { kind: "over", label: "Sobrante" });
});

test("las ventas cobradas cuentan aunque cocina no las haya entregado", () => {
  const s = summarizeShift([
    { status: "pending", total: 100, payment_method: "cash" },
    { status: "preparing", total: 50, payment_method: "card" },
    { status: "cancelled", total: 80, payment_method: "cash" },
  ], []);
  assert.equal(s.sales, 150);
  assert.equal(s.cashSales, 100);
  assert.equal(s.cancelled, 1);
});

test("reporte del cierre del día", () => {
  const r = dayReport({
    orders: [
      { status: "delivered", total: 1180, subtotal: 1180, payment_method: "cash", source: "pos", ncf: "B0200000002", ncf_type: "B02",
        order_items: [{ product_name: "Pizza", quantity: 2, subtotal: 1000 }, { product_name: "Refresco", quantity: 2, subtotal: 180 }] },
      { status: "pending", total: 590, subtotal: 590, payment_method: "card", source: "qr", ncf: "B0200000001", ncf_type: "B02",
        order_items: [{ product_name: "Pizza", quantity: 1, subtotal: 500 }, { product_name: "Refresco", quantity: 1, subtotal: 90 }] },
      { status: "cancelled", total: 300, payment_method: "cash", source: "pos" },
    ],
    refunds: [],
    shifts: [
      { id: "a", user_name: "Ana", opened_at: "", closed_at: "", status: "closed", opening_cash: 500, closing_cash: 1670, expected_cash: 1680, cash_difference: -10, total_sales: 1180 },
      { id: "b", user_name: "Luis", opened_at: "", closed_at: null, status: "open", opening_cash: 0, closing_cash: null, expected_cash: null, cash_difference: null, total_sales: 0 },
    ],
    movements: [{ type: "out", amount: 50 }],
    settings: { tax_enabled: true, tax_rate: 18, tax_inclusive: true },
  });
  assert.equal(r.summary.sales, 1770);
  assert.equal(r.summary.cashSales, 1180);
  assert.equal(r.summary.cardSales, 590);
  assert.equal(r.tax, 270); // 1770 − 1770/1.18
  assert.equal(r.net, 1500);
  assert.equal(r.cancelledCount, 1);
  assert.deepEqual(r.ncf, [{ tipo: "B02", count: 2, first: "B0200000001", last: "B0200000002" }]);
  assert.deepEqual(r.topProducts[0], { name: "Pizza", qty: 3, amount: 1500 });
  assert.equal(r.openShifts, 1);
  assert.equal(r.cashDifference, -10);
  assert.deepEqual(r.bySource, { pos: 1, qr: 1 });
});

test("límites del día local", () => {
  const { start, end } = localDayBounds("2026-11-27");
  assert.ok(new Date(start) < new Date(end));
  assert.equal(new Date(end).getTime() - new Date(start).getTime(), 86_399_999);
});

import { cashierReport } from "../src/lib/cash.ts";

test("reporte por cajero y consolidado", () => {
  const shift = (id: string, user_id: string, user_name: string, diff: number | null, status: "open" | "closed" = "closed") =>
    ({ id, user_id, user_name, opened_at: "", closed_at: null, status, opening_cash: 0, closing_cash: null, expected_cash: null, cash_difference: diff, total_sales: 0 });
  const { rows, total } = cashierReport({
    shifts: [shift("s1", "ana", "Ana", -20), shift("s2", "ana", "Ana", 0), shift("s3", "luis", "Luis", 15), shift("s4", "luis", "Luis", null, "open")],
    orders: [
      { id: "o1", shift_id: "s1", status: "delivered", total: 300, payment_method: "cash" },
      { id: "o2", shift_id: "s2", status: "pending", total: 200, payment_method: "card", discount_amount: 10 },
      { id: "o3", shift_id: "s3", status: "delivered", total: 1000, payment_method: "transfer", tip: 50 },
      { id: "o4", shift_id: "s3", status: "cancelled", total: 80, payment_method: "cash" },
      { id: "o5", shift_id: null, status: "delivered", total: 999, payment_method: "cash" }, // fuera de turno: no cuenta
    ],
    refunds: [{ order_id: "o1", amount: 50, refund_method: "cash" }],
  });
  assert.deepEqual(rows.map((r) => [r.cashier, r.shifts, r.orders, r.sales, r.cashDifference, r.shortShifts, r.overShifts, r.openShifts]), [
    ["Luis", 2, 1, 1000, 15, 0, 1, 1],
    ["Ana", 2, 2, 500, -20, 1, 0, 0],
  ]);
  assert.equal(rows[1].refunds, 50);
  assert.equal(rows[1].averageTicket, 250);
  assert.equal(total.sales, 1500);
  assert.equal(total.orders, 3);
  assert.equal(total.cashDifference, -5);
  assert.equal(total.cancelled, 1);
  assert.equal(total.averageTicket, 500);
});
