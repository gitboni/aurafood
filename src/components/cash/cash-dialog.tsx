"use client";

// Caja del turno: resumen, entradas/salidas de efectivo y corte con
// conteo por billetes y monedas. Usado por el POS y por el panel.
import { useEffect, useState } from "react";
import { ArrowDownCircle, ArrowUpCircle, Calculator, CheckCircle2, Loader2, Printer, Wallet } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import type { Shift } from "@/lib/types";
import { cashVerdict, countTotal, DOP_BILLS, DOP_COINS, type CashCount } from "@/lib/cash";
import { getSettings } from "@/lib/settings";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { currentUser, loadShiftState, money, type ShiftState } from "./cash-data";
import { ShiftReport } from "./shift-report";

type Tab = "summary" | "movement" | "close";

export function CashDialog({
  shift, tenantId, open, onOpenChange, onClosed, startTab = "summary", actor,
}: {
  shift: Shift;
  tenantId: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onClosed?: (s: Shift) => void;
  startTab?: Tab;
  /** Persona que opera la caja (cajero por código); si no, el usuario de la sesión */
  actor?: { id: string; name: string } | null;
}) {
  const supabase = createClient();
  const [tab, setTab] = useState<Tab>(startTab);
  const [state, setState] = useState<ShiftState | null>(null);
  const [restaurantName, setRestaurantName] = useState("");
  // Movimiento
  const [movType, setMovType] = useState<"in" | "out">("out");
  const [movAmount, setMovAmount] = useState("");
  const [movReason, setMovReason] = useState("");
  // Corte
  const [count, setCount] = useState<CashCount>({});
  const [direct, setDirect] = useState("");
  const [useDirect, setUseDirect] = useState(false);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [closed, setClosed] = useState<Shift | null>(null);

  async function reload() {
    setState(await loadShiftState(supabase, closed ?? shift));
  }

  useEffect(() => {
    if (!open) return;
    setTab(startTab);
    setClosed(null);
    reload();
    getSettings(tenantId).then((s) => setRestaurantName(s.restaurant_name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, shift.id]);

  const counted = useDirect ? Number(parseFloat(direct) || 0) : countTotal(count);
  const hasCount = useDirect ? direct !== "" : Object.values(count).some((q) => q > 0);
  const diff = state ? counted - state.expected : 0;
  const verdict = cashVerdict(diff);

  async function addMovement() {
    const amount = parseFloat(movAmount);
    if (!(amount > 0)) { toast.error("Indica un monto"); return; }
    if (!movReason.trim()) { toast.error("Indica el motivo"); return; }
    const me = actor ?? (await currentUser(supabase));
    const { error } = await supabase.from("cash_movements").insert({
      restaurant_id: tenantId, shift_id: shift.id, type: movType, amount, reason: movReason.trim(),
      created_by: me?.id ?? null, created_by_name: me?.name ?? null,
    });
    if (error) { toast.error("No se pudo registrar"); return; }
    toast.success(movType === "in" ? "Entrada registrada" : "Salida registrada");
    setMovAmount(""); setMovReason("");
    reload();
  }

  async function closeShift() {
    if (!state) return;
    if (!hasCount) { toast.error("Cuenta el efectivo de la caja"); return; }
    if (verdict.kind !== "ok" && !notes.trim()) {
      toast.error(`Hay un ${verdict.label.toLowerCase()} de ${money(Math.abs(diff))}: explica el motivo en las notas`);
      return;
    }
    setBusy(true);
    const me = actor ?? (await currentUser(supabase));
    const fresh = await loadShiftState(supabase, shift); // recalcular justo al cerrar
    const finalDiff = Math.round((counted - fresh.expected) * 100) / 100;
    const { data, error } = await supabase
      .from("shifts")
      .update({
        closing_cash: counted,
        expected_cash: fresh.expected,
        cash_difference: finalDiff,
        closing_breakdown: useDirect ? null : count,
        total_sales: fresh.summary.sales,
        total_orders: fresh.summary.orders,
        total_cancelled: fresh.summary.cancelled,
        notes: notes.trim() || null,
        closed_at: new Date().toISOString(),
        closed_by_name: me?.name ?? null,
        status: "closed",
      })
      .eq("id", shift.id)
      .eq("status", "open")
      .select("*")
      .single();
    setBusy(false);
    if (error || !data) { toast.error("No se pudo cerrar el turno (¿ya estaba cerrado?)"); return; }
    setState(fresh);
    setClosed(data as Shift);
    toast.success(`Turno cerrado · ${cashVerdict(finalDiff).label}`);
    onClosed?.(data as Shift);
  }

  const s = state?.summary;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg p-0 gap-0">
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle className="flex items-center gap-2 font-display text-xl font-medium">
            <Wallet className="h-5 w-5 text-primary" /> {closed ? "Corte de caja" : "Caja"}
          </DialogTitle>
          <p className="text-xs text-muted-foreground">
            {shift.user_name} · abierto {new Date(shift.opened_at).toLocaleTimeString("es-DO", { hour: "2-digit", minute: "2-digit" })} · fondo {money(shift.opening_cash)}
          </p>
        </DialogHeader>

        {closed && state ? (
          <div className="space-y-3 bg-neutral-100 p-4">
            <div className="max-h-[60vh] overflow-y-auto rounded-md shadow-sm ring-1 ring-neutral-200">
              <ShiftReport shift={closed} state={state} restaurantName={restaurantName} />
            </div>
            <div className="flex gap-2 print:hidden">
              <Button className="flex-1" onClick={() => window.print()}><Printer className="mr-1.5 h-4 w-4" /> Imprimir corte</Button>
              <Button variant="outline" onClick={() => onOpenChange(false)}>Listo</Button>
            </div>
          </div>
        ) : !state || !s ? (
          <div className="flex h-40 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>
        ) : (
          <>
            <div className="flex gap-1 border-b px-4 pt-3">
              {([["summary", "Resumen"], ["movement", "Entrada / salida"], ["close", "Cerrar turno"]] as const).map(([k, label]) => (
                <button key={k} onClick={() => setTab(k)}
                  className={`rounded-t-lg px-3 py-2 text-sm font-medium transition-colors ${tab === k ? "border-b-2 border-primary text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                  {label}
                </button>
              ))}
            </div>

            <div className="max-h-[62vh] overflow-y-auto p-5">
              {tab === "summary" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    {[["Efectivo", s.cashSales], ["Tarjeta", s.cardSales], ["Transferencia", s.transferSales]].map(([l, v]) => (
                      <div key={l as string} className="rounded-xl border p-3">
                        <p className="text-[11px] text-muted-foreground">{l}</p>
                        <p className="font-display text-lg font-semibold tabular-nums">{money(v as number)}</p>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-1 rounded-xl border bg-muted/30 p-3 text-sm">
                    <Line label={`Órdenes cobradas`} value={String(s.orders)} />
                    <Line label="Total vendido" value={money(s.sales)} strong />
                    {s.discounts > 0 && <Line label="Descuentos" value={`−${money(s.discounts)}`} />}
                    {s.tips > 0 && <Line label="Propinas" value={money(s.tips)} />}
                    {s.refunds > 0 && <Line label="Reembolsos" value={`−${money(s.refunds)}`} />}
                    {s.cancelled > 0 && <Line label="Anuladas" value={String(s.cancelled)} />}
                  </div>
                  <ExpectedBox shift={shift} state={state} />
                  <Button className="w-full" onClick={() => setTab("close")}><Calculator className="mr-1.5 h-4 w-4" /> Hacer el corte</Button>
                </div>
              )}

              {tab === "movement" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => setMovType("out")} className={`flex items-center justify-center gap-2 rounded-xl border py-3 text-sm font-medium ${movType === "out" ? "border-destructive bg-destructive/10 text-destructive" : "text-muted-foreground"}`}>
                      <ArrowUpCircle className="h-4 w-4" /> Salida (pago, retiro)
                    </button>
                    <button onClick={() => setMovType("in")} className={`flex items-center justify-center gap-2 rounded-xl border py-3 text-sm font-medium ${movType === "in" ? "border-success bg-success/10 text-success" : "text-muted-foreground"}`}>
                      <ArrowDownCircle className="h-4 w-4" /> Entrada (cambio)
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <Input type="number" inputMode="decimal" min={0} step="0.01" placeholder="Monto" className="w-32" value={movAmount} onChange={(e) => setMovAmount(e.target.value)} />
                    <Input placeholder="Motivo (ej: pago a proveedor de hielo)" value={movReason} onChange={(e) => setMovReason(e.target.value)} />
                  </div>
                  <Button className="w-full" onClick={addMovement}>Registrar {movType === "in" ? "entrada" : "salida"}</Button>
                  {state.movements.length > 0 && (
                    <div className="divide-y rounded-xl border text-sm">
                      {state.movements.map((m) => (
                        <div key={m.id} className="flex items-center justify-between px-3 py-2">
                          <span className="flex items-center gap-2">
                            {m.type === "in" ? <ArrowDownCircle className="h-4 w-4 text-success" /> : <ArrowUpCircle className="h-4 w-4 text-destructive" />}
                            {m.reason} <span className="text-xs text-muted-foreground">· {m.created_by_name}</span>
                          </span>
                          <span className={`font-semibold tabular-nums ${m.type === "in" ? "text-success" : "text-destructive"}`}>{m.type === "in" ? "+" : "−"}{money(Number(m.amount))}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === "close" && (
                <div className="space-y-4">
                  <ExpectedBox shift={shift} state={state} />
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium">Cuenta el efectivo de la caja</p>
                    <button className="text-xs text-primary hover:underline" onClick={() => setUseDirect((v) => !v)}>
                      {useDirect ? "Contar por billetes y monedas" : "Escribir el total directo"}
                    </button>
                  </div>
                  {useDirect ? (
                    <Input type="number" inputMode="decimal" min={0} step="0.01" placeholder="Total contado" className="h-11 text-lg" value={direct} onChange={(e) => setDirect(e.target.value)} />
                  ) : (
                    <div className="space-y-3">
                      {([["Billetes", DOP_BILLS], ["Monedas", DOP_COINS]] as const).map(([label, dens]) => (
                        <div key={label}>
                          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
                          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                            {dens.map((d) => {
                              const q = count[String(d)] ?? 0;
                              return (
                                <label key={d} className={`rounded-lg border p-2 ${q > 0 ? "border-primary/40 bg-primary/5" : ""}`}>
                                  <span className="block text-xs font-semibold">${d}</span>
                                  <Input type="number" inputMode="numeric" min={0} step={1} placeholder="0" className="mt-1 h-8 text-sm"
                                    value={q || ""} onChange={(e) => setCount((c) => ({ ...c, [String(d)]: Math.max(0, Math.trunc(Number(e.target.value) || 0)) }))} />
                                  {q > 0 && <span className="mt-0.5 block text-[10px] text-muted-foreground tabular-nums">{money(q * d)}</span>}
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className={`flex items-center justify-between rounded-xl px-4 py-3 ${!hasCount ? "bg-muted" : verdict.kind === "ok" ? "bg-success/10 text-success" : verdict.kind === "over" ? "bg-info/10 text-info" : "bg-destructive/10 text-destructive"}`}>
                    <div>
                      <p className="text-xs">Contado {money(counted)} · esperado {money(state.expected)}</p>
                      <p className="font-semibold">{hasCount ? verdict.label : "Sin contar"}</p>
                    </div>
                    <span className="font-display text-2xl font-semibold tabular-nums">{hasCount ? `${diff > 0 ? "+" : ""}${money(diff)}` : "—"}</span>
                  </div>

                  <Textarea rows={2} placeholder={verdict.kind !== "ok" && hasCount ? "Explica el sobrante o faltante (obligatorio)" : "Notas del cierre (opcional)"} value={notes} onChange={(e) => setNotes(e.target.value)} />
                  <Button className="h-11 w-full text-base" disabled={busy || !hasCount} onClick={closeShift}>
                    {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
                    Cerrar turno
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between ${strong ? "font-semibold" : "text-muted-foreground"}`}>
      <span>{label}</span><span className="tabular-nums text-foreground">{value}</span>
    </div>
  );
}

function ExpectedBox({ shift, state }: { shift: Shift; state: ShiftState }) {
  const s = state.summary;
  return (
    <div className="space-y-1 rounded-xl border p-3 text-sm">
      <Line label="Fondo inicial" value={money(shift.opening_cash)} />
      <Line label="+ Ventas en efectivo" value={money(s.cashSales)} />
      {s.cashRefunds > 0 && <Line label="− Reembolsos en efectivo" value={money(s.cashRefunds)} />}
      {state.cashIn > 0 && <Line label="+ Entradas" value={money(state.cashIn)} />}
      {state.cashOut > 0 && <Line label="− Salidas" value={money(state.cashOut)} />}
      <div className="mt-1 flex justify-between border-t pt-1.5 font-semibold">
        <span>Debe haber en caja</span><span className="font-display text-lg tabular-nums">{money(state.expected)}</span>
      </div>
    </div>
  );
}
