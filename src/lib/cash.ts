// ============================================================
// Caja: conteo de efectivo, cuadre del turno y cierre del día.
// Módulo puro (se prueba con `npm test`).
// ============================================================

import { summarizeShift, type ShiftSummary } from "./shift-summary.ts";
import { invoiceTotals, type InvoiceSettings } from "./invoice.ts";
import type { PaymentDetails, PaymentMethod } from "./types.ts";

/** Billetes y monedas de RD$ (de mayor a menor). */
export const DOP_BILLS = [2000, 1000, 500, 200, 100, 50] as const;
export const DOP_COINS = [25, 10, 5, 1] as const;
export const DOP_DENOMINATIONS = [...DOP_BILLS, ...DOP_COINS];

/** Conteo de efectivo: denominación → cantidad de piezas. */
export type CashCount = Record<string, number>;

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export function countTotal(count: CashCount | null | undefined): number {
  if (!count) return 0;
  return r2(Object.entries(count).reduce((s, [den, qty]) => s + Number(den) * Math.max(0, Math.trunc(Number(qty) || 0)), 0));
}

/** Efectivo que debería haber en la caja al cerrar el turno. */
export function expectedCash(p: { opening: number; cashSales: number; cashRefunds: number; cashIn: number; cashOut: number }): number {
  return r2(Number(p.opening) + Number(p.cashSales) - Number(p.cashRefunds) + Number(p.cashIn) - Number(p.cashOut));
}

export function cashVerdict(diff: number): { kind: "ok" | "over" | "short"; label: string } {
  const d = r2(diff);
  if (Math.abs(d) < 0.005) return { kind: "ok", label: "Cuadra" };
  return d > 0 ? { kind: "over", label: "Sobrante" } : { kind: "short", label: "Faltante" };
}

// ── Cierre del día ────────────────────────────────────────────
export type DayOrder = {
  status: string;
  total: number;
  subtotal?: number | null;
  discount_amount?: number | null;
  discount_percent?: number | null;
  tip?: number | null;
  source?: string | null;
  payment_method?: PaymentMethod | null;
  payment_details?: PaymentDetails | null;
  ncf?: string | null;
  ncf_type?: string | null;
  order_items?: { product_name: string; quantity: number; subtotal: number }[] | null;
};

export type DayShift = {
  id: string;
  user_name: string | null;
  opened_at: string;
  closed_at: string | null;
  status: "open" | "closed";
  opening_cash: number;
  closing_cash: number | null;
  expected_cash: number | null;
  cash_difference: number | null;
  total_sales: number;
};

export type DayReport = ReturnType<typeof dayReport>;

export function dayReport(input: {
  orders: DayOrder[];
  refunds: { amount: number; refund_method: "cash" | "card" | "transfer" | "store_credit" }[];
  shifts: DayShift[];
  movements: { type: "in" | "out"; amount: number }[];
  settings: InvoiceSettings | null;
}) {
  const summary: ShiftSummary = summarizeShift(input.orders, input.refunds);
  const paid = input.orders.filter((o) => o.status !== "cancelled");
  const cancelled = input.orders.filter((o) => o.status === "cancelled");

  // Impuestos con el mismo cálculo de la factura
  let net = 0;
  let tax = 0;
  for (const o of paid) {
    const t = invoiceTotals(o, input.settings);
    net += t.net;
    tax += t.tax;
  }

  // Rango de NCF emitidos por tipo
  const ncfMap = new Map<string, string[]>();
  for (const o of paid) {
    if (!o.ncf) continue;
    const tipo = o.ncf_type || o.ncf.slice(0, 3);
    ncfMap.set(tipo, [...(ncfMap.get(tipo) ?? []), o.ncf]);
  }
  const ncf = [...ncfMap.entries()]
    .map(([tipo, list]) => {
      const sorted = [...list].sort();
      return { tipo, count: sorted.length, first: sorted[0], last: sorted[sorted.length - 1] };
    })
    .sort((a, b) => a.tipo.localeCompare(b.tipo));

  // Productos más vendidos
  const prod = new Map<string, { name: string; qty: number; amount: number }>();
  for (const o of paid) {
    for (const it of o.order_items ?? []) {
      const p = prod.get(it.product_name) ?? { name: it.product_name, qty: 0, amount: 0 };
      p.qty += Number(it.quantity) || 0;
      p.amount = r2(p.amount + (Number(it.subtotal) || 0));
      prod.set(it.product_name, p);
    }
  }
  const topProducts = [...prod.values()].sort((a, b) => b.amount - a.amount).slice(0, 10);

  const cashIn = r2(input.movements.filter((m) => m.type === "in").reduce((s, m) => s + Number(m.amount), 0));
  const cashOut = r2(input.movements.filter((m) => m.type === "out").reduce((s, m) => s + Number(m.amount), 0));
  const closed = input.shifts.filter((s) => s.status === "closed");

  return {
    summary,
    net: r2(net),
    tax: r2(tax),
    cancelledCount: cancelled.length,
    cancelledAmount: r2(cancelled.reduce((s, o) => s + Number(o.total || 0), 0)),
    bySource: {
      pos: paid.filter((o) => o.source !== "qr").length,
      qr: paid.filter((o) => o.source === "qr").length,
    },
    averageTicket: summary.orders ? r2(summary.sales / summary.orders) : 0,
    ncf,
    topProducts,
    cashIn,
    cashOut,
    openShifts: input.shifts.filter((s) => s.status === "open").length,
    shifts: input.shifts,
    cashExpected: r2(closed.reduce((s, x) => s + Number(x.expected_cash || 0), 0)),
    cashCounted: r2(closed.reduce((s, x) => s + Number(x.closing_cash || 0), 0)),
    cashDifference: r2(closed.reduce((s, x) => s + Number(x.cash_difference || 0), 0)),
  };
}

/** Límites [inicio, fin] de un día local en ISO (UTC). `day` = "YYYY-MM-DD". */
export function localDayBounds(day: string): { start: string; end: string } {
  const [y, m, d] = day.split("-").map(Number);
  const start = new Date(y, m - 1, d, 0, 0, 0, 0);
  const end = new Date(y, m - 1, d, 23, 59, 59, 999);
  return { start: start.toISOString(), end: end.toISOString() };
}

/** "YYYY-MM-DD" del día local de una fecha. */
export function localDayKey(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

// ── Reporte por cajero (y consolidado) ───────────────────────
export type CashierRow = {
  cashierId: string;
  cashier: string;
  shifts: number;
  openShifts: number;
  orders: number;
  sales: number;
  cash: number;
  card: number;
  transfer: number;
  discounts: number;
  tips: number;
  refunds: number;
  cancelled: number;
  averageTicket: number;
  cashDifference: number;
  shortShifts: number;
  overShifts: number;
};

/**
 * Agrupa los turnos por cajero. `orders` y `refunds` deben traer el
 * shift_id / order_id para asignarlos al turno correcto.
 */
export function cashierReport(input: {
  shifts: (DayShift & { user_id: string })[];
  orders: (DayOrder & { id: string; shift_id: string | null })[];
  refunds: { order_id: string; amount: number; refund_method: "cash" | "card" | "transfer" | "store_credit" }[];
}): { rows: CashierRow[]; total: CashierRow } {
  const groups = new Map<string, { name: string; shifts: typeof input.shifts }>();
  for (const s of input.shifts) {
    const g = groups.get(s.user_id) ?? { name: s.user_name ?? "—", shifts: [] };
    g.shifts.push(s);
    groups.set(s.user_id, g);
  }

  const rows: CashierRow[] = [];
  for (const [cashierId, g] of groups) {
    const ids = new Set(g.shifts.map((s) => s.id));
    const orders = input.orders.filter((o) => o.shift_id && ids.has(o.shift_id));
    const orderIds = new Set(orders.filter((o) => o.status !== "cancelled").map((o) => o.id));
    const refunds = input.refunds.filter((r) => orderIds.has(r.order_id));
    const sum = summarizeShift(orders, refunds);
    const closed = g.shifts.filter((s) => s.status === "closed");
    rows.push({
      cashierId,
      cashier: g.name,
      shifts: g.shifts.length,
      openShifts: g.shifts.length - closed.length,
      orders: sum.orders,
      sales: sum.sales,
      cash: sum.cashSales,
      card: sum.cardSales,
      transfer: sum.transferSales,
      discounts: sum.discounts,
      tips: sum.tips,
      refunds: sum.refunds,
      cancelled: sum.cancelled,
      averageTicket: sum.orders ? r2(sum.sales / sum.orders) : 0,
      cashDifference: r2(closed.reduce((s, x) => s + Number(x.cash_difference || 0), 0)),
      shortShifts: closed.filter((x) => Number(x.cash_difference || 0) < -0.004).length,
      overShifts: closed.filter((x) => Number(x.cash_difference || 0) > 0.004).length,
    });
  }
  rows.sort((a, b) => b.sales - a.sales);

  const keys: (keyof CashierRow)[] = ["shifts", "openShifts", "orders", "sales", "cash", "card", "transfer", "discounts", "tips", "refunds", "cancelled", "cashDifference", "shortShifts", "overShifts"];
  const total = { cashierId: "*", cashier: "Consolidado", averageTicket: 0 } as CashierRow;
  for (const k of keys) (total as Record<string, number | string>)[k] = r2(rows.reduce((s, r) => s + Number(r[k]), 0));
  total.averageTicket = total.orders ? r2(total.sales / total.orders) : 0;
  return { rows, total };
}
