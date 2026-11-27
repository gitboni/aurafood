import assert from "node:assert/strict";
import test from "node:test";
import { paymentDetailsFromPeople, personPayments, splitEvenly, validateMixedPayment } from "../src/lib/pos-payments.ts";
import { summarizeShift } from "../src/lib/shift-summary.ts";

test("divide una cuenta sin perder centavos", () => {
  assert.deepEqual(splitEvenly(10, 3), [3.34, 3.33, 3.33]);
  assert.equal(splitEvenly(10, 3).reduce((sum, amount) => sum + amount, 0), 10);
});

test("registra el método y el total de cada persona", () => {
  const payments = personPayments(12.5, ["cash", "card", "transfer"]);
  assert.deepEqual(payments, [
    { person: 1, method: "cash", amount: 4.17 },
    { person: 2, method: "card", amount: 4.17 },
    { person: 3, method: "transfer", amount: 4.16 },
  ]);
  assert.deepEqual(paymentDetailsFromPeople(payments), {
    cash: 4.17,
    card: 4.17,
    transfer: 4.16,
    change: 0,
    people: payments,
  });
});

test("solo permite cambio respaldado por efectivo", () => {
  assert.equal(validateMixedPayment(10, { cash: 5, card: 5 }).valid, true);
  assert.equal(validateMixedPayment(10, { cash: 1, card: 15 }).valid, false);
  assert.equal(validateMixedPayment(10, { cash: 11 }).change, 1);
  assert.equal(validateMixedPayment(10, { cash: "1e309" }).valid, false);
});

test("resume caja por método, descuentos, propinas y reembolsos", () => {
  const summary = summarizeShift([
    { status: "delivered", total: 20, payment_method: "cash", tip: 2, discount_amount: 1 },
    { status: "delivered", total: 30, payment_method: "mixed", payment_details: { cash: 12, card: 20, transfer: 0, change: 2 } },
    { status: "cancelled", total: 8, payment_method: "cash" },
  ], [{ amount: 3, refund_method: "cash" }, { amount: 4, refund_method: "card" }]);
  assert.deepEqual(summary, {
    sales: 50, netSales: 43, orders: 2, cancelled: 1,
    cashSales: 30, cardSales: 20, transferSales: 0,
    tips: 2, discounts: 1, refunds: 7, cashRefunds: 3,
  });
});
