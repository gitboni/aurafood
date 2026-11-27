import type { PaymentDetails, PaymentTender, PersonPayment } from "@/lib/types";

const CENTS = 100;
const EPSILON = 0.009;

export function money(value: unknown): number {
  const amount = typeof value === "number" ? value : Number.parseFloat(String(value));
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * CENTS) / CENTS : 0;
}

/** Divide el total en importes exactos a centavos, sin perder ni crear dinero. */
export function splitEvenly(total: number, people: number): number[] {
  const count = Math.max(1, Math.min(20, Math.trunc(people)));
  const cents = Math.max(0, Math.round(total * CENTS));
  const base = Math.floor(cents / count);
  const remainder = cents % count;
  return Array.from({ length: count }, (_, index) => (base + (index < remainder ? 1 : 0)) / CENTS);
}

export function personPayments(total: number, methods: PaymentTender[]): PersonPayment[] {
  return splitEvenly(total, methods.length || 1).map((amount, index) => ({
    person: index + 1,
    method: methods[index] ?? "cash",
    amount,
  }));
}

export function paymentDetailsFromPeople(payments: PersonPayment[]): PaymentDetails {
  const details: PaymentDetails = { cash: 0, card: 0, transfer: 0, change: 0, people: payments };
  for (const payment of payments) details[payment.method] += money(payment.amount);
  details.cash = Math.round(details.cash * CENTS) / CENTS;
  details.card = Math.round(details.card * CENTS) / CENTS;
  details.transfer = Math.round(details.transfer * CENTS) / CENTS;
  return details;
}

/** Valida que el desglose cubra la orden y que el cambio proceda solo de efectivo. */
export function validateMixedPayment(total: number, values: { cash?: unknown; card?: unknown; transfer?: unknown }) {
  const cash = money(values.cash);
  const card = money(values.card);
  const transfer = money(values.transfer);
  const paid = Math.round((cash + card + transfer) * CENTS) / CENTS;
  const remaining = Math.round((total - paid) * CENTS) / CENTS;
  const change = remaining < 0 ? -remaining : 0;
  return {
    cash,
    card,
    transfer,
    remaining,
    change,
    valid: remaining <= EPSILON && change <= cash + EPSILON,
  };
}
