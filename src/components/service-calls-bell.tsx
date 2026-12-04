"use client";

// Campana del personal: llamadas abiertas desde las mesas (mesero o cuenta).
// Avisa con sonido y mensaje al llegar una nueva y permite marcarla atendida.
import { useEffect, useRef, useState } from "react";
import { Bell, BellRing, Check, ReceiptText } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { useTenantId } from "@/lib/tenant-client";
import { currentUser } from "@/components/cash/cash-data";
import { cn } from "@/lib/utils";
import { mesaLabel } from "@/lib/table-label";

type Call = { id: string; table_label: string; kind: "waiter" | "bill"; created_at: string; status: string };

const KIND_LABEL = { waiter: "Llama al mesero", bill: "Pide la cuenta" } as const;

function ding() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const t = ctx.currentTime;
    [988, 1319].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.25, t + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.18 + 0.25);
      o.connect(g).connect(ctx.destination);
      o.start(t + i * 0.18);
      o.stop(t + i * 0.18 + 0.27);
    });
    setTimeout(() => ctx.close(), 1000);
  } catch { /* el navegador bloquea el audio hasta que se toque la pantalla */ }
}

function ago(iso: string) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return min < 1 ? "ahora" : `hace ${min} min`;
}

export function ServiceCallsBell() {
  const { tenantId } = useTenantId();
  const [calls, setCalls] = useState<Call[]>([]);
  const [open, setOpen] = useState(false);
  const [, setTick] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const supabase = createClient();

  async function load() {
    if (!tenantId) return;
    const { data, error } = await supabase
      .from("service_calls")
      .select("id, table_label, kind, created_at, status")
      .eq("restaurant_id", tenantId)
      .eq("status", "open")
      .order("created_at");
    if (!error) setCalls((data ?? []) as Call[]);
  }

  useEffect(() => {
    if (!tenantId) return;
    load();
    const channel = supabase
      .channel(`service-calls-${tenantId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "service_calls", filter: `restaurant_id=eq.${tenantId}` }, (payload) => {
        const row = payload.new as Partial<Call>;
        if (payload.eventType === "INSERT" && row.status === "open") {
          ding();
          // El aviso tapa la campana unos segundos: lleva su propio botón para abrir la lista
          toast.info(`${mesaLabel(String(row.table_label ?? ""))}: ${KIND_LABEL[row.kind as Call["kind"]] ?? "llama"}`, {
            duration: 10_000,
            action: { label: "Ver", onClick: () => setOpen(true) },
          });
        }
        load();
      })
      .subscribe();
    const t = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => { supabase.removeChannel(channel); clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  async function attend(c: Call) {
    setCalls((prev) => prev.filter((x) => x.id !== c.id));
    const me = await currentUser(supabase);
    const { error } = await supabase
      .from("service_calls")
      .update({ status: "done", attended_at: new Date().toISOString(), attended_by_name: me?.name ?? null })
      .eq("id", c.id);
    if (error) { toast.error("No se pudo marcar como atendida"); load(); }
  }

  const count = calls.length;
  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title={count ? `${count} mesa${count === 1 ? "" : "s"} llamando` : "Llamadas de las mesas"}
        className={cn(
          "relative flex h-9 items-center gap-2 rounded-lg px-2.5 text-sm transition-colors",
          count ? "bg-warning/15 text-warning-foreground hover:bg-warning/25 dark:text-warning" : "text-muted-foreground hover:bg-muted hover:text-foreground"
        )}
      >
        {count ? <BellRing className="h-4 w-4 animate-pulse" /> : <Bell className="h-4 w-4" />}
        {count > 0 && (
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[11px] font-bold text-white">{count}</span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-50 w-72 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-xl">
          <p className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Llamadas de las mesas</p>
          {count === 0 ? (
            <p className="px-3 py-5 text-center text-sm text-muted-foreground">Ninguna mesa está llamando.</p>
          ) : (
            <ul className="max-h-80 divide-y overflow-y-auto">
              {calls.map((c) => (
                <li key={c.id} className="flex items-center gap-3 px-3 py-2.5">
                  <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", c.kind === "bill" ? "bg-info/15 text-info" : "bg-warning/15 text-warning-foreground dark:text-warning")}>
                    {c.kind === "bill" ? <ReceiptText className="h-4 w-4" /> : <BellRing className="h-4 w-4" />}
                  </span>
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block text-sm font-semibold">{mesaLabel(c.table_label)}</span>
                    <span className="text-xs text-muted-foreground">{KIND_LABEL[c.kind] ?? c.kind} · {ago(c.created_at)}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => attend(c)}
                    className="flex h-8 items-center gap-1 rounded-lg bg-success/15 px-2 text-xs font-medium text-success hover:bg-success/25"
                    title="Marcar como atendida"
                  >
                    <Check className="h-3.5 w-3.5" /> Atendida
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
