"use client";

// ============================================================
// Cierre del día (reporte Z): consolida todos los turnos y ventas
// de una fecha. Al cerrarlo se guarda una foto inmutable.
// ============================================================

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertTriangle, CalendarCheck, CheckCircle2, Loader2, Lock, Printer } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { useTenantId } from "@/lib/tenant-client";
import type { DayClosure } from "@/lib/types";
import { cashVerdict, dayReport, localDayBounds, localDayKey, type DayReport, type DayShift } from "@/lib/cash";
import { getSettings } from "@/lib/settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { currentUser, money } from "@/components/cash/cash-data";

export default function DayClosePage() {
  const supabase = createClient();
  const { tenantId } = useTenantId();
  const pathname = usePathname() ?? "";
  const base = pathname.match(/^\/r\/[^/]+/)?.[0] ?? "";
  const [day, setDay] = useState(localDayKey());
  const [report, setReport] = useState<DayReport | null>(null);
  const [closure, setClosure] = useState<DayClosure | null>(null);
  const [restaurantName, setRestaurantName] = useState("");
  const [loading, setLoading] = useState(true);
  const [notes, setNotes] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [unbilledQr, setUnbilledQr] = useState(0);
  const [noShift, setNoShift] = useState({ count: 0, amount: 0 });
  const [pendingDays, setPendingDays] = useState<{ day: string; orders: number; sales: number }[]>([]);
  const [closures, setClosures] = useState<DayClosure[]>([]);

  // Días de los últimos 60 con ventas y sin cierre + historial de cierres
  async function loadHistory() {
    if (!tenantId) return;
    const since = new Date();
    since.setDate(since.getDate() - 60);
    const [{ data: orders }, { data: closed }] = await Promise.all([
      supabase.from("orders").select("created_at, total, status, source, shift_id").eq("restaurant_id", tenantId).gte("created_at", since.toISOString()),
      supabase.from("day_closures").select("*").eq("restaurant_id", tenantId).order("business_date", { ascending: false }).limit(60),
    ]);
    const closedSet = new Set(((closed ?? []) as DayClosure[]).map((c) => c.business_date));
    const byDay = new Map<string, { orders: number; sales: number }>();
    for (const o of orders ?? []) {
      if (o.status === "cancelled" || (o.source === "qr" && !o.shift_id)) continue;
      const k = localDayKey(new Date(o.created_at));
      const v = byDay.get(k) ?? { orders: 0, sales: 0 };
      v.orders += 1;
      v.sales += Number(o.total || 0);
      byDay.set(k, v);
    }
    setPendingDays([...byDay.entries()].filter(([k]) => !closedSet.has(k)).map(([k, v]) => ({ day: k, ...v })).sort((a, b) => b.day.localeCompare(a.day)));
    setClosures((closed ?? []) as DayClosure[]);
  }

  async function load() {
    if (!tenantId) return;
    setLoading(true);
    const settings = await getSettings(tenantId);
    setRestaurantName(settings.restaurant_name);

    const { data: existing } = await supabase
      .from("day_closures").select("*").eq("restaurant_id", tenantId).eq("business_date", day).maybeSingle();
    setClosure((existing as DayClosure) ?? null);
    if (existing) {
      setUnbilledQr(0);
      setNoShift({ count: 0, amount: 0 });
      setReport((existing as DayClosure).report as DayReport);
      setLoading(false);
      return;
    }

    const { start, end } = localDayBounds(day);
    const [{ data: orders }, { data: refunds }, { data: dayShifts }, { data: openShifts }] = await Promise.all([
      supabase.from("orders").select("*, order_items(*)").eq("restaurant_id", tenantId).gte("created_at", start).lte("created_at", end),
      supabase.from("refunds").select("amount, refund_method").eq("restaurant_id", tenantId).gte("created_at", start).lte("created_at", end),
      supabase.from("shifts").select("*").eq("restaurant_id", tenantId).gte("opened_at", start).lte("opened_at", end).order("opened_at"),
      supabase.from("shifts").select("*").eq("restaurant_id", tenantId).eq("status", "open").lte("opened_at", end),
    ]);
    // Turnos del día + cualquier caja que siga abierta (aunque se abriera antes)
    const shifts = [...(dayShifts ?? []), ...(openShifts ?? []).filter((o) => !(dayShifts ?? []).some((d) => d.id === o.id))] as DayShift[];
    const { data: movements } = shifts.length
      ? await supabase.from("cash_movements").select("type, amount").in("shift_id", shifts.map((s) => s.id))
      : { data: [] };

    // Un pedido QR solo es venta cuando se cobra en caja (ahí recibe el turno)
    const all = orders ?? [];
    const billed = all.filter((o) => o.source !== "qr" || o.shift_id || o.status === "cancelled");
    setUnbilledQr(all.filter((o) => o.source === "qr" && !o.shift_id && o.status !== "cancelled").length);
    // Ventas cobradas que no pertenecen a ninguna caja: no aparecen en ningún corte
    const outside = all.filter((o) => o.source !== "qr" && !o.shift_id && o.status !== "cancelled");
    setNoShift({ count: outside.length, amount: outside.reduce((s, o) => s + Number(o.total || 0), 0) });
    setReport(dayReport({ orders: billed, refunds: refunds ?? [], shifts, movements: movements ?? [], settings }));
    setLoading(false);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, day]);

  useEffect(() => {
    loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  async function closeDay() {
    if (!report || !tenantId) return;
    setSaving(true);
    const me = await currentUser(supabase);
    const { data, error } = await supabase
      .from("day_closures")
      .insert({ restaurant_id: tenantId, business_date: day, report, notes: notes.trim() || null, closed_by: me?.id ?? null, closed_by_name: me?.name ?? null })
      .select("*")
      .single();
    setSaving(false);
    setConfirm(false);
    if (error || !data) {
      toast.error(/23505|unique/i.test(error?.message ?? "") ? "Ese día ya está cerrado" : "No se pudo cerrar el día");
      load();
      return;
    }
    setClosure(data as DayClosure);
    toast.success("Día cerrado");
    loadHistory();
  }

  const isToday = day === localDayKey();
  const canClose = !!report && !closure && report.openShifts === 0 && (report.summary.orders > 0 || report.shifts.length > 0);

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-14 lg:top-0 z-20 flex flex-wrap items-center gap-3 border-b bg-background/85 px-6 py-4 backdrop-blur supports-[backdrop-filter]:bg-background/70 print:hidden">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><CalendarCheck className="h-[18px] w-[18px]" /></span>
        <div>
          <h1 className="font-display text-2xl font-medium tracking-tight">Cierre del día</h1>
          <p className="text-xs text-muted-foreground">Reporte Z: consolida todos los turnos y ventas de la fecha</p>
        </div>
        <div className="flex-1" />
        <Input type="date" value={day} max={localDayKey()} onChange={(e) => e.target.value && setDay(e.target.value)} className="w-auto" />
        <Button variant="outline" size="sm" disabled={!report} onClick={() => window.print()}><Printer className="mr-1.5 h-4 w-4" /> Imprimir</Button>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 p-6">
        {loading || !report ? (
          <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
        ) : (
          <>
            {/* Estado del cierre */}
            {closure ? (
              <div className="flex items-center gap-3 rounded-xl border border-success/30 bg-success/10 p-4 text-success print:hidden">
                <Lock className="h-5 w-5" />
                <div className="text-sm">
                  <p className="font-semibold">Día cerrado</p>
                  <p className="text-success/80">Por {closure.closed_by_name ?? "—"} el {new Date(closure.created_at).toLocaleString("es-DO")}. Los totales de abajo son la foto guardada en ese momento.</p>
                </div>
              </div>
            ) : report.openShifts > 0 ? (
              <div className="flex items-center gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm print:hidden">
                <AlertTriangle className="h-5 w-5 text-warning" />
                <p className="flex-1">
                  Hay <strong>{report.openShifts} caja{report.openShifts === 1 ? "" : "s"} abierta{report.openShifts === 1 ? "" : "s"}</strong>. Cada cajero debe hacer su corte (o un supervisor desde Corte de caja) antes de cerrar el día.
                </p>
                <Link href={`${base}/admin/shifts`}><Button size="sm" variant="outline">Ir a Corte de caja</Button></Link>
              </div>
            ) : null}
            {!closure && noShift.count > 0 && (
              <div className="flex items-center gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm print:hidden">
                <AlertTriangle className="h-5 w-5 text-warning" />
                <p>
                  <strong>{noShift.count} venta{noShift.count === 1 ? "" : "s"} fuera de turno por {money(noShift.amount)}</strong>: se cobraron sin caja abierta,
                  así que no están en ningún corte y el efectivo de los cortes no las incluye. Revísalas antes de cerrar.
                </p>
              </div>
            )}
            {!closure && unbilledQr > 0 && (
              <div className="flex items-center gap-3 rounded-xl border border-info/30 bg-info/10 p-4 text-sm print:hidden">
                <AlertTriangle className="h-5 w-5 text-info" />
                <p><strong>{unbilledQr} pedido{unbilledQr === 1 ? "" : "s"} QR sin cobrar</strong> en este día. No cuentan como venta hasta que se cobren en caja.</p>
              </div>
            )}

            <DayReportView report={report} day={day} restaurantName={restaurantName} closure={closure} />

            {!closure && (
              <div className="space-y-3 rounded-xl border bg-card p-4 print:hidden">
                <Textarea rows={2} placeholder="Observaciones del día (opcional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
                <Button className="h-11 w-full text-base" disabled={!canClose} onClick={() => setConfirm(true)}>
                  <CheckCircle2 className="mr-2 h-4 w-4" />
                  {report.openShifts > 0 ? "Cierra primero las cajas abiertas" : !canClose ? "Sin movimientos para cerrar" : `Cerrar el día ${new Date(`${day}T12:00:00`).toLocaleDateString("es-DO")}`}
                </Button>
                {!isToday && <p className="text-center text-xs text-muted-foreground">Estás cerrando un día anterior.</p>}
              </div>
            )}
          </>
        )}
      </main>

      <section className="mx-auto grid max-w-5xl gap-4 px-6 pb-10 md:grid-cols-2 print:hidden">
        <div className="rounded-xl border bg-card p-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Días pendientes de cerrar ({pendingDays.length})</p>
          {pendingDays.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todo al día: no hay días con ventas sin cerrar.</p>
          ) : (
            <div className="divide-y">
              {pendingDays.map((p) => (
                <button key={p.day} onClick={() => setDay(p.day)}
                  className={`flex w-full items-center justify-between gap-2 py-2 text-left text-sm hover:text-primary ${p.day === day ? "font-semibold text-primary" : ""}`}>
                  <span>{new Date(`${p.day}T12:00:00`).toLocaleDateString("es-DO", { weekday: "short", day: "2-digit", month: "short" })}</span>
                  <span className="text-xs text-muted-foreground">{p.orders} órdenes</span>
                  <span className="tabular-nums">{money(p.sales)}</span>
                  <span className="text-xs text-warning-foreground dark:text-warning">{p.day === localDayKey() ? "hoy" : "sin cerrar"}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="rounded-xl border bg-card p-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Cierres realizados</p>
          {closures.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aún no se ha cerrado ningún día.</p>
          ) : (
            <div className="divide-y">
              {closures.map((c) => {
                const rep = c.report as DayReport;
                return (
                  <button key={c.id} onClick={() => setDay(c.business_date)}
                    className={`flex w-full items-center justify-between gap-2 py-2 text-left text-sm hover:text-primary ${c.business_date === day ? "font-semibold text-primary" : ""}`}>
                    <span className="flex items-center gap-1.5"><Lock className="h-3 w-3 text-success" />{new Date(`${c.business_date}T12:00:00`).toLocaleDateString("es-DO", { day: "2-digit", month: "short", year: "numeric" })}</span>
                    <span className="tabular-nums">{money(rep?.summary?.sales ?? 0)}</span>
                    <span className={`w-20 text-right text-xs tabular-nums ${cashVerdict(rep?.cashDifference ?? 0).kind === "short" ? "text-destructive" : "text-muted-foreground"}`}>
                      {(rep?.cashDifference ?? 0) > 0 ? "+" : ""}{money(rep?.cashDifference ?? 0)}
                    </span>
                    <span className="hidden text-xs text-muted-foreground sm:inline">{c.closed_by_name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <ConfirmDialog
        open={confirm}
        title="Cerrar el día"
        description={`Se guardará el reporte Z con ventas de ${money(report?.summary.sales ?? 0)} y una diferencia de caja de ${money(report?.cashDifference ?? 0)}. El cierre no se puede deshacer.`}
        confirmLabel={saving ? "Cerrando…" : "Cerrar el día"}
        onConfirm={closeDay}
        onCancel={() => setConfirm(false)}
      />
    </div>
  );
}

function DayReportView({ report: r, day, restaurantName, closure }: { report: DayReport; day: string; restaurantName: string; closure: DayClosure | null }) {
  const s = r.summary;
  const verdict = cashVerdict(r.cashDifference);
  return (
    <div id="receipt-content" className="space-y-5 print:space-y-3 print:font-mono print:text-[11px]">
      <div className="hidden text-center print:block">
        <p className="text-[15px] font-extrabold uppercase">{restaurantName}</p>
        <p className="font-bold uppercase tracking-widest">Cierre del día (Z)</p>
        <p>{new Date(`${day}T12:00:00`).toLocaleDateString("es-DO", { weekday: "long", day: "2-digit", month: "long", year: "numeric" })}</p>
        {closure && <p>Cerrado por {closure.closed_by_name} · {new Date(closure.created_at).toLocaleString("es-DO")}</p>}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 print:grid-cols-2 print:gap-1">
        <Kpi label="Ventas del día" value={money(s.sales)} hint={`${s.orders} órdenes · ticket medio ${money(r.averageTicket)}`} />
        <Kpi label="Ventas netas" value={money(s.netSales)} hint={s.refunds ? `reembolsos −${money(s.refunds)}` : "sin reembolsos"} />
        <Kpi label="ITBIS" value={money(r.tax)} hint={`base ${money(r.net)}`} />
        <Kpi label="Diferencia de caja" value={`${r.cashDifference > 0 ? "+" : ""}${money(r.cashDifference)}`} hint={verdict.label}
          tone={verdict.kind === "ok" ? "text-success" : verdict.kind === "over" ? "text-info" : "text-destructive"} />
      </div>

      <div className="grid gap-4 md:grid-cols-2 print:grid-cols-1 print:gap-2">
        <Panel title="Ventas por forma de pago">
          <L label="Efectivo" value={money(s.cashSales)} />
          <L label="Tarjeta" value={money(s.cardSales)} />
          <L label="Transferencia" value={money(s.transferSales)} />
          <L label="Total" value={money(s.sales)} strong />
          <div className="my-1.5 border-t" />
          <L label="Descuentos" value={`−${money(s.discounts)}`} />
          <L label="Propinas" value={money(s.tips)} />
          <L label="Reembolsos" value={`−${money(s.refunds)}`} />
          <L label={`Anuladas (${r.cancelledCount})`} value={money(r.cancelledAmount)} />
          <L label="Órdenes caja / QR" value={`${r.bySource.pos} / ${r.bySource.qr}`} />
        </Panel>

        <Panel title="Efectivo">
          <L label="Esperado (cortes)" value={money(r.cashExpected)} />
          <L label="Contado (cortes)" value={money(r.cashCounted)} />
          <L label="Diferencia" value={`${r.cashDifference > 0 ? "+" : ""}${money(r.cashDifference)}`} strong />
          <div className="my-1.5 border-t" />
          <L label="Entradas de caja" value={money(r.cashIn)} />
          <L label="Salidas de caja" value={money(r.cashOut)} />
        </Panel>

        <Panel title={`Cortes por cajero (${r.shifts.length})`}>
          {r.shifts.length === 0 && <p className="text-sm text-muted-foreground">Sin turnos este día.</p>}
          {r.shifts.map((sh) => {
            const v = cashVerdict(Number(sh.cash_difference ?? 0));
            return (
              <div key={sh.id} className="flex items-center justify-between gap-2 py-0.5 text-sm">
                <span className="truncate">{sh.user_name}{sh.status === "open" && <span className="ml-1.5 rounded bg-warning/15 px-1 text-[11px] text-warning-foreground dark:text-warning">abierta</span>}</span>
                <span className="tabular-nums text-muted-foreground">{money(sh.total_sales)}</span>
                <span className={`w-28 text-right tabular-nums font-medium ${sh.status === "open" ? "text-muted-foreground" : v.kind === "ok" ? "text-success" : v.kind === "over" ? "text-info" : "text-destructive"}`}>
                  {sh.status === "open" ? "—" : `${Number(sh.cash_difference) > 0 ? "+" : ""}${money(Number(sh.cash_difference ?? 0))}`}
                </span>
              </div>
            );
          })}
        </Panel>

        <Panel title="Comprobantes fiscales emitidos">
          {r.ncf.length === 0 && <p className="text-sm text-muted-foreground">No se emitieron NCF.</p>}
          {r.ncf.map((n) => (
            <div key={n.tipo} className="py-0.5 text-sm">
              <div className="flex justify-between"><span className="font-medium">{n.tipo}</span><span className="tabular-nums">{n.count}</span></div>
              <p className="text-xs text-muted-foreground tabular-nums">{n.first} → {n.last}</p>
            </div>
          ))}
        </Panel>
      </div>

      <Panel title="Productos más vendidos">
        {r.topProducts.length === 0 && <p className="text-sm text-muted-foreground">Sin ventas.</p>}
        {r.topProducts.map((p, i) => (
          <div key={p.name} className="flex justify-between gap-2 py-0.5 text-sm">
            <span className="truncate"><span className="mr-2 text-muted-foreground">{i + 1}.</span>{p.name}</span>
            <span className="tabular-nums text-muted-foreground">{p.qty} u.</span>
            <span className="w-24 text-right tabular-nums">{money(p.amount)}</span>
          </div>
        ))}
      </Panel>

      {closure?.notes && <p className="text-sm italic text-muted-foreground">Observaciones: {closure.notes}</p>}
    </div>
  );
}

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4 print:border-0 print:p-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 font-display text-2xl font-semibold tabular-nums print:text-base ${tone ?? ""}`}>{value}</p>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border bg-card p-4 print:border-0 print:p-1">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}

function L({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between py-0.5 text-sm ${strong ? "font-semibold" : ""}`}>
      <span className={strong ? "" : "text-muted-foreground"}>{label}</span><span className="tabular-nums">{value}</span>
    </div>
  );
}
