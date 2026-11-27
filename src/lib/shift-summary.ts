import type { PaymentDetails, PaymentMethod, RefundMethod } from "@/lib/types";
import { money } from "./pos-payments.ts";

type ShiftOrder = {
  status: string;
  total: number;
  tip?: number | null;
  discount_amount?: number | null;
  payment_method?: PaymentMethod | null;
  payment_details?: PaymentDetails | null;
};

type ShiftRefund = { amount: number; refund_method: RefundMethod };

export type ShiftSummary = {
  sales: number;
  netSales: number;
  orders: number;
  cancelled: number;
  cashSales: number;
  cardSales: number;
  transferSales: number;
  tips: number;
  discounts: number;
  refunds: number;
  cashRefunds: number;
};

export function summarizeShift(orders: ShiftOrder[], refunds: ShiftRefund[]): ShiftSummary {
  // Cuenta todo lo COBRADO en el turno: las ventas de caja se cobran al crearlas
  // y los pedidos QR al facturarlos (ahí reciben el turno). Antes solo se contaban
  // las "delivered", y lo que cocina no marcaba como entregado no cuadraba.
  const delivered = orders.filter((order) => order.status !== "cancelled");
  const summary: ShiftSummary = {
    sales: 0, netSales: 0, orders: delivered.length,
    cancelled: orders.filter((order) => order.status === "cancelled").length,
    cashSales: 0, cardSales: 0, transferSales: 0, tips: 0, discounts: 0, refunds: 0, cashRefunds: 0,
  };

  for (const order of delivered) {
    summary.sales += money(order.total);
    summary.tips += money(order.tip);
    summary.discounts += money(order.discount_amount);
    if (order.payment_method === "cash") summary.cashSales += money(order.total);
    if (order.payment_method === "card") summary.cardSales += money(order.total);
    if (order.payment_method === "transfer") summary.transferSales += money(order.total);
    if (order.payment_method === "mixed") {
      const details = order.payment_details;
      summary.cashSales += money(details?.cash) - money(details?.change);
      summary.cardSales += money(details?.card);
      summary.transferSales += money(details?.transfer);
    }
  }
  for (const refund of refunds) {
    const amount = money(refund.amount);
    summary.refunds += amount;
    if (refund.refund_method === "cash") summary.cashRefunds += amount;
  }
  for (const key of Object.keys(summary) as (keyof ShiftSummary)[]) {
    summary[key] = Math.round(summary[key] * 100) / 100;
  }
  summary.netSales = Math.round((summary.sales - summary.refunds) * 100) / 100;
  return summary;
}
