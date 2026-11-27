"use client";

// ============================================================
// Reporte por cajero y consolidado en un rango de fechas.
// ============================================================

import { Fragment, useEffect, useState } from "react";
import { ChevronDown, Download, Loader2, Printer, UserCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useTenantId } from "@/lib/tenant-client";
import type { Shift } from "@/lib/types";
import { cashierReport, cashVerdict, localDayBounds, localDayKey, type CashierRow } from "@/lib/cash";
import { getSettings } from "@/lib/settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ShiftReport } from "@/components/cash/shift-report";
import { loadShiftState, money, type ShiftState } from "@/components/cash/cash-data";

function shiftDays(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localDayKey(d);
}

const PRESETS = [
  { label: "Hoy", from: () => localDayKey(), to: () => localDayKey() },
  { label: "Ayer", from: () => shiftDays(1), to: () => shiftDays(1) },
  { label: "7 días", from: () => shiftDays(6), to: () => localDayKey() },
  { label: "Este mes", from: () => { const d = new Date(); return localDayKey(new Date(d.getFullYear(), d.getMonth(), 1)); }, to: () => localDayKey() },
];

export default function CashierReportPage() {
  const supabase = createClient();
  const { tenantId } = useTenantId();
  const [from, setFrom] = useState(localDayKey());
  const [to, setTo] = useState(localDayKey());
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<CashierRow[]>([]);
  const [total, setTotal] = useState<CashierRow | null>(null);
  const [shifts, setShifts] = useState<(Shift & { user_id: string })[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [report, setReport] = useState<{ shift: Shift; state: ShiftState } | null>(null);
  const [restaurantName, setRestaurantName] = useState("");

  async function load() {
    if (!tenantId) return;
    setLoading(true);
    const start = localDayBounds(from).start;
    const end = localDayBounds(to < from ? from : to).end;
    const { data: sh } = await supabase
      .from("shifts").select("*").eq("restaurant_id", tenantId)
      .gte("opened_at", start).lte("opened_at", end).order("opened_at", { ascending: false });
    const list = (sh ?? []) as (Shift & { user_id: string })[];
    const ids = list.map((s) => s.id);
    const { data: orders } = ids.length ? await supabase.from("orders").select("*").in("shift_id", ids) : { data: [] };
    const paidIds = (orders ?? []).filter((o) => o.status !== "cancelled").map((o) => o.id);
    const { data: refunds } = paidIds.length
      ? await supabase.from("refunds").select("order_id, amount, refund_method").in("order_id", paidIds)
      : { data: [] };
    const r = cashierReport({ shifts: list, orders: orders ?? [], refunds: refunds ?? [] });
    setShifts(list);
    setRows(r.rows);
    setTotal(r.total);
    setLoading(false);
  }

  useEffect(() => {
    load();
    if (tenantId) getSettings(tenantId).then((s) => setRestaurantName(s.restaurant_name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, from, to]);

  function exportCsv() {
    const head = ["Cajero", "Turnos", "Ordenes", "Ventas", "Efectivo", "Tarjeta", "Transferencia", "Descuentos", "Propinas", "Reembolsos", "Anuladas", "Ticket medio", "Diferencia caja", "Turnos con faltante", "Turnos con sobrante"];
    const line = (r: CashierRow) => [r.cashier, r.shifts, r.orders, r.sales, r.cash, r.card, r.transfer, r.discounts, r.tips, r.refunds, r.cancelled, r.averageTicket, r.cashDifference, r.shortShifts, r.overShifts]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",");
    const csv = [head.join(","), ...rows.map(line), ...(total ? [line(total)] : [])].join("\n");
    const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `cajeros_${from}_${to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const diffTone = (d: number) => {
    const v = cashVerdict(d);
    return v.kind === "ok" ? "text-success" : v.kind === "over" ? "text-info" : "text-destructive";
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-14 lg:top-0 z-20 flex flex-wrap items-center gap-3 border-b bg-background/85 px-6 py-4 backdrop-blur supports-[backdrop-filter]:bg-background/70 print:hidden">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><UserCheck className="h-[18px] w-[18px]" /></span>
        <div>
          <h1 className="font-display text-2xl font-medium tracking-tight">Reporte de cajeros</h1>
          <p className="text-xs text-muted-foreground">Ventas y cuadres por cajero, y el consolidado del periodo</p>
        </div>
        <div className="flex-1" />
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg bg-muted p-1">
            {PRESETS.map((p) => {
              const active = from === p.from() && to === p.to();
              return (
                <button key={p.label} onClick={() => { setFrom(p.from()); setTo(p.to()); }}
                  className={`rounded-md px-2.5 py-1 text-sm font-medium ${active ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
                  {p.label}
                </button>
              );
            })}
          </div>
          <Input type="date" value={from} max={localDayKey()} onChange={(e) => e.target.value && setFrom(e.target.value)} className="w-auto" />
          <span className="text-muted-foreground">→</span>
          <Input type="date" value={to} max={localDayKey()} onChange={(e) => e.target.value && setTo(e.target.value)} className="w-auto" />
          <Button variant="outline" size="sm" onClick={exportCsv} disabled={!rows.length}><Download className="mr-1.5 h-4 w-4" /> CSV</Button>
          <Button variant="outline" size="sm" onClick={() => window.print()} disabled={!rows.length}><Printer className="mr-1.5 h-4 w-4" /> Imprimir</Button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 p-6">
        {loading ? (
          <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
        ) : !rows.length ? (
          <p className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">No hay turnos en este periodo.</p>
        ) : (
          <>
            {total && (
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Kpi label="Ventas (consolidado)" value={money(total.sales)} hint={`${total.orders} órdenes · ticket ${money(total.averageTicket)}`} />
                <Kpi label="Efectivo / Tarjeta / Transf." value={money(total.cash)} hint={`${money(total.card)} · ${money(total.transfer)}`} />
                <Kpi label="Turnos" value={String(total.shifts)} hint={total.openShifts ? `${total.openShifts} aún abiertos` : "todos cerrados"} />
                <Kpi label="Diferencia de caja" value={`${total.cashDifference > 0 ? "+" : ""}${money(total.cashDifference)}`}
                  hint={`${total.shortShifts} con faltante · ${total.overShifts} con sobrante`} tone={diffTone(total.cashDifference)} />
              </div>
            )}

            <div id="receipt-content" className="print-wide overflow-x-auto rounded-xl border bg-card">
              <p className="hidden p-2 text-center font-bold print:block">{restaurantName} · Reporte de cajeros · {from} → {to}</p>
              <table className="w-full min-w-[900px] text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Cajero</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Turnos</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Órdenes</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Ventas</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Efectivo</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Tarjeta</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Transf.</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Desc.</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Reemb.</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Anul.</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Ticket</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Dif. caja</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((r) => (
                    <Fragment key={r.cashierId}>
                      <tr className="cursor-pointer hover:bg-muted/40" onClick={() => setExpanded((e) => (e === r.cashierId ? null : r.cashierId))}>
                        <td className="px-4 py-2.5 font-medium">
                          <span className="flex items-center gap-1.5">
                            <ChevronDown className={`h-3.5 w-3.5 text-muted-foreground transition-transform print:hidden ${expanded === r.cashierId ? "rotate-180" : ""}`} />
                            {r.cashier}
                            {r.openShifts > 0 && <span className="rounded bg-success/10 px-1 text-[11px] text-success">caja abierta</span>}
                          </span>
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums">{r.shifts}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums">{r.orders}</td>
                        <td className="px-2 py-2.5 text-right font-semibold tabular-nums">{money(r.sales)}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums">{money(r.cash)}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums">{money(r.card)}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums">{money(r.transfer)}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums text-muted-foreground">{money(r.discounts)}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums text-muted-foreground">{money(r.refunds)}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums text-muted-foreground">{r.cancelled}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums">{money(r.averageTicket)}</td>
                        <td className={`px-4 py-2.5 text-right font-semibold tabular-nums ${diffTone(r.cashDifference)}`}>
                          {r.cashDifference > 0 ? "+" : ""}{money(r.cashDifference)}
                          {(r.shortShifts > 0 || r.overShifts > 0) && <span className="block text-[11px] font-normal text-muted-foreground">{r.shortShifts}F · {r.overShifts}S</span>}
                        </td>
                      </tr>
                      {expanded === r.cashierId && (
                        <tr className="bg-muted/20 print:hidden">
                          <td colSpan={12} className="px-6 py-3">
                            <div className="space-y-1">
                              {shifts.filter((s) => s.user_id === r.cashierId).map((s) => (
                                <div key={s.id} className="flex items-center gap-3 text-xs">
                                  <span className="w-48 text-muted-foreground">
                                    {new Date(s.opened_at).toLocaleString("es-DO", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                                    {" → "}
                                    {s.closed_at ? new Date(s.closed_at).toLocaleTimeString("es-DO", { hour: "2-digit", minute: "2-digit" }) : "abierta"}
                                  </span>
                                  <span className="w-28 tabular-nums">ventas {money(s.total_sales)}</span>
                                  <span className={`w-28 tabular-nums font-medium ${s.status === "open" ? "text-muted-foreground" : diffTone(Number(s.cash_difference ?? 0))}`}>
                                    {s.status === "open" ? "sin corte" : `${Number(s.cash_difference) > 0 ? "+" : ""}${money(Number(s.cash_difference ?? 0))}`}
                                  </span>
                                  {s.status === "closed" && (
                                    <button className="flex items-center gap-1 text-primary hover:underline"
                                      onClick={async () => setReport({ shift: s, state: await loadShiftState(supabase, s) })}>
                                      <Printer className="h-3 w-3" /> ver corte
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
                {total && (
                  <tfoot className="border-t-2 bg-muted/40 font-semibold">
                    <tr>
                      <td className="px-4 py-2.5">Consolidado</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{total.shifts}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{total.orders}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{money(total.sales)}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{money(total.cash)}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{money(total.card)}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{money(total.transfer)}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{money(total.discounts)}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{money(total.refunds)}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{total.cancelled}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{money(total.averageTicket)}</td>
                      <td className={`px-4 py-2.5 text-right tabular-nums ${diffTone(total.cashDifference)}`}>{total.cashDifference > 0 ? "+" : ""}{money(total.cashDifference)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <p className="text-xs text-muted-foreground print:hidden">Toca un cajero para ver sus turnos y reimprimir cada corte. F = turnos con faltante, S = con sobrante.</p>
          </>
        )}
      </main>

      <Dialog open={!!report} onOpenChange={(v) => !v && setReport(null)}>
        <DialogContent className="sm:max-w-md p-0 gap-0">
          <DialogHeader className="border-b px-5 py-4"><DialogTitle>Corte de {report?.shift.user_name}</DialogTitle></DialogHeader>
          {report && (
            <div className="space-y-3 bg-neutral-100 p-4">
              <div className="max-h-[60vh] overflow-y-auto rounded-md ring-1 ring-neutral-200">
                <ShiftReport shift={report.shift} state={report.state} restaurantName={restaurantName} />
              </div>
              <Button className="w-full" onClick={() => window.print()}><Printer className="mr-1.5 h-4 w-4" /> Imprimir</Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 font-display text-2xl font-semibold tabular-nums ${tone ?? ""}`}>{value}</p>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}
