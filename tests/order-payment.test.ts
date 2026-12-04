import assert from "node:assert/strict";
import test from "node:test";
import { invoiceGroup, isPaid, isPendingCharge, statusAfterCharge } from "../src/lib/order-payment.ts";

test("un pedido QR sin cobrar está por cobrar; cancelado no", () => {
  assert.equal(isPendingCharge({ id: "a", status: "preparing", source: "qr" }), true);
  assert.equal(isPendingCharge({ id: "a", status: "delivered", source: "qr" }), true);
  assert.equal(isPendingCharge({ id: "a", status: "cancelled", source: "qr" }), false);
  assert.equal(isPendingCharge({ id: "a", status: "pending", source: "qr", paid_at: "2026-11-27T10:00:00Z" }), false);
});

test("órdenes antiguas: POS o QR con turno cuentan como cobradas", () => {
  assert.equal(isPaid({ id: "a", status: "pending", source: "pos" }), true);
  assert.equal(isPaid({ id: "a", status: "delivered", source: "qr", shift_id: "s1" }), true);
  assert.equal(isPaid({ id: "a", status: "delivered", source: "qr" }), false);
});

test("cobrar no saca de cocina lo que aún se prepara", () => {
  assert.equal(statusAfterCharge("pending"), "pending");
  assert.equal(statusAfterCharge("preparing"), "preparing");
  assert.equal(statusAfterCharge("ready"), "delivered");
  assert.equal(statusAfterCharge("delivered"), "delivered");
});

test("reimprimir una mesa cobrada junta trae todas sus cuentas", () => {
  const all = [
    { id: "a", status: "delivered", source: "qr", paid_at: "x" },
    { id: "b", status: "delivered", source: "qr", paid_at: "x", invoice_order_id: "a" },
    { id: "c", status: "delivered", source: "qr", paid_at: "x", invoice_order_id: "a" },
    { id: "d", status: "delivered", source: "qr", paid_at: "y" },
  ];
  assert.deepEqual(invoiceGroup(all[1], all).map((o) => o.id), ["a", "b", "c"]);
  assert.deepEqual(invoiceGroup(all[3], all).map((o) => o.id), ["d"]);
});
