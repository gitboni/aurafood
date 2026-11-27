"use client";

// Carga de datos de caja compartida por el POS y el panel.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CashMovement, Shift } from "@/lib/types";
import { summarizeShift, type ShiftSummary } from "@/lib/shift-summary";
import { expectedCash } from "@/lib/cash";

export type ShiftState = {
  summary: ShiftSummary;
  movements: CashMovement[];
  cashIn: number;
  cashOut: number;
  expected: number;
};

export async function loadShiftState(supabase: SupabaseClient, shift: Shift): Promise<ShiftState> {
  const [{ data: orders }, { data: movs }] = await Promise.all([
    supabase.from("orders").select("*").eq("shift_id", shift.id),
    supabase.from("cash_movements").select("*").eq("shift_id", shift.id).order("created_at", { ascending: false }),
  ]);
  const paidIds = (orders ?? []).filter((o) => o.status !== "cancelled").map((o) => o.id);
  const { data: refunds } = paidIds.length
    ? await supabase.from("refunds").select("amount, refund_method").in("order_id", paidIds)
    : { data: [] };
  const summary = summarizeShift(orders ?? [], refunds ?? []);
  const movements = (movs ?? []) as CashMovement[];
  const cashIn = movements.filter((m) => m.type === "in").reduce((s, m) => s + Number(m.amount), 0);
  const cashOut = movements.filter((m) => m.type === "out").reduce((s, m) => s + Number(m.amount), 0);
  return {
    summary,
    movements,
    cashIn,
    cashOut,
    expected: expectedCash({ opening: shift.opening_cash, cashSales: summary.cashSales, cashRefunds: summary.cashRefunds, cashIn, cashOut }),
  };
}

export async function currentUser(supabase: SupabaseClient) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: profile } = await supabase.from("profiles").select("display_name, role").eq("id", user.id).maybeSingle();
  return { id: user.id, name: (profile?.display_name as string) || user.email || "Usuario", role: (profile?.role as string) ?? "" };
}

export const money = (n: number) => {
  const v = Number(n) || 0;
  const abs = Math.abs(v).toLocaleString("es-DO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${v < -0.004 ? "−" : ""}$${abs}`;
};
