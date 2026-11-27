"use client";

// Corte de caja (supervisión): turnos abiertos de cada cajero,
// cierre por supervisor e historial con reimpresión del corte.
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarCheck, Clock, Loader2, Printer, Wallet } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { Shift } from "@/lib/types";
import { useTenantId } from "@/lib/tenant-client";
import { cashVerdict } from "@/lib/cash";
import { getSettings } from "@/lib/settings";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CashDialog } from "@/components/cash/cash-dialog";
import { ShiftReport } from "@/components/cash/shift-report";
import { loadShiftState, money, type ShiftState } from "@/components/cash/cash-data";

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("es-DO", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";

export default function ShiftsPage() {
  const supabase = createClient();
  const { tenantId } = useTenantId();
  const pathname = usePathname() ?? "";
  const base = pathname.match(/^\/r\/[^/]+/)?.[0] ?? "";
  const [openShifts, setOpenShifts] = useState<(Shift & { live?: ShiftState })[]>([]);
  const [history, setHistory] = useState<Shift[]>([]);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<Shift | null>(null);
  const [report, setReport] = useState<{ shift: Shift; state: ShiftState } | null>(null);
  const [restaurantName, setRestaurantName] = useState("");

  async function load() {
    if (!tenantId) return;
    const [{ data: open }, { data: past }] = await Promise.all([
      supabase.from("shifts").select("*").eq("restaurant_id", tenantId).eq("status", "open").order("opened_at"),
      supabase.from("shifts").select("*").eq("restaurant_id", tenantId).eq("status", "closed").order("closed_at", { ascending: false }).limit(50),
    ]);
    const withLive = await Promise.all(((open ?? []) as Shift[]).map(async (s) => ({ ...s, live: await loadShiftState(supabase, s) })));
    setOpenShifts(withLive);
    setHistory((past ?? []) as Shift[]);
    setLoading(false);
  }

  useEffect(() => {
    if (!tenantId) return;
    load();
    getSettings(tenantId).then((s) => setRestaurantName(s.restaurant_name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  async function showReport(s: Shift) {
    setReport({ shift: s, state: await loadShiftState(supabase, s) });
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-14 lg:top-0 z-20 flex flex-wrap items-center gap-3 border-b bg-background/85 px-6 py-4 backdrop-blur supports-[backdrop-filter]:bg-background/70">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><Clock className="h-[18px] w-[18px]" /></span>
        <div>
          <h1 className="font-display text-2xl font-medium tracking-tight">Corte de caja</h1>
          <p className="text-xs text-muted-foreground">Cada cajero abre y cierra su turno desde el POS (botón Caja)</p>
        </div>
        <div className="flex-1" />
        <Link href={`${base}/admin/day-close`}>
          <Button variant="outline" size="sm"><CalendarCheck className="mr-1.5 h-4 w-4" /> Cierre del día</Button>
        </Link>
      </header>

      <main className="mx-auto max-w-5xl space-y-8 p-6">
        {loading ? (
          <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
        ) : (
          <>
            <section>
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Turnos abiertos ({openShifts.length})</h2>
              {openShifts.length === 0 ? (
                <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No hay cajas abiertas ahora mismo.</p>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {openShifts.map((s) => (
                    <div key={s.id} className="rounded-xl border bg-card p-4">
                      <div className="flex items-start gap-3">
                        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-success/10 text-success"><Wallet className="h-[18px] w-[18px]" /></span>
                        <div className="flex-1">
                          <p className="font-medium">{s.user_name}</p>
                          <p className="text-xs text-muted-foreground">Desde {fmt(s.opened_at)} · fondo {money(s.opening_cash)}</p>
                        </div>
                        <span className="rounded-full bg-success/10 px-2 py-0.5 text-xs font-medium text-success">Abierta</span>
                      </div>
                      {s.live && (
                        <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
                          <div className="rounded-lg bg-muted/50 p-2"><p className="text-muted-foreground">Vendido</p><p className="font-semibold tabular-nums">{money(s.live.summary.sales)}</p></div>
                          <div className="rounded-lg bg-muted/50 p-2"><p className="text-muted-foreground">Órdenes</p><p className="font-semibold tabular-nums">{s.live.summary.orders}</p></div>
                          <div className="rounded-lg bg-muted/50 p-2"><p className="text-muted-foreground">Debe haber</p><p className="font-semibold tabular-nums">{money(s.live.expected)}</p></div>
                        </div>
                      )}
                      <Button variant="outline" className="mt-3 w-full" onClick={() => setActive(s)}>Ver caja y hacer el corte</Button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section>
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Historial de cortes</h2>
              <div className="overflow-hidden rounded-xl border bg-card">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Cajero</th>
                      <th className="px-3 py-2.5 font-semibold">Turno</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Ventas</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Esperado</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Contado</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Diferencia</th>
                      <th className="w-10" />
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {history.map((s) => {
                      const v = cashVerdict(Number(s.cash_difference ?? 0));
                      return (
                        <tr key={s.id}>
                          <td className="px-4 py-2.5 font-medium">{s.user_name}</td>
                          <td className="px-3 py-2.5 text-xs text-muted-foreground">{fmt(s.opened_at)} → {fmt(s.closed_at)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{money(s.total_sales)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{s.expected_cash != null ? money(s.expected_cash) : "—"}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{s.closing_cash != null ? money(s.closing_cash) : "—"}</td>
                          <td className={`px-3 py-2.5 text-right font-semibold tabular-nums ${v.kind === "ok" ? "text-success" : v.kind === "over" ? "text-info" : "text-destructive"}`}>
                            {s.cash_difference != null ? `${s.cash_difference > 0 ? "+" : ""}${money(s.cash_difference)}` : "—"}
                            <span className="ml-1 text-[11px] font-normal">{v.label}</span>
                          </td>
                          <td className="pr-3">
                            <button className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" title="Ver e imprimir el corte" onClick={() => showReport(s)}>
                              <Printer className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {history.length === 0 && (
                      <tr><td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">Sin cortes todavía</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>

      {active && tenantId && (
        <CashDialog
          shift={active}
          tenantId={tenantId}
          open={!!active}
          onOpenChange={(v) => { if (!v) { setActive(null); load(); } }}
          startTab="summary"
        />
      )}

      <Dialog open={!!report} onOpenChange={(v) => !v && setReport(null)}>
        <DialogContent className="sm:max-w-md p-0 gap-0">
          <DialogHeader className="border-b px-5 py-4"><DialogTitle>Corte de {report?.shift.user_name}</DialogTitle></DialogHeader>
          {report && (
            <div className="space-y-3 bg-neutral-100 p-4">
              <div className="max-h-[60vh] overflow-y-auto rounded-md ring-1 ring-neutral-200">
                <ShiftReport shift={report.shift} state={report.state} restaurantName={restaurantName} />
              </div>
              <Button className="w-full print:hidden" onClick={() => window.print()}><Printer className="mr-1.5 h-4 w-4" /> Imprimir</Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
