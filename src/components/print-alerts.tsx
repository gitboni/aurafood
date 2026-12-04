"use client";

// Aviso en las pantallas operativas cuando una comanda o factura no se
// pudo imprimir (impresora apagada, sin papel, sin red…). Solo aparece
// si hay fallos; desde aquí se reintenta.
import { useEffect, useRef, useState } from "react";
import { PrinterIcon } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { useTenantId } from "@/lib/tenant-client";
import { retryPrintJob } from "@/lib/print/client";

type Job = { id: string; label: string | null; last_error: string | null; created_at: string; attempts: number };

export function PrintAlerts() {
  const { tenantId } = useTenantId();
  const [failed, setFailed] = useState<Job[]>([]);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const supabase = createClient();

  async function load() {
    if (!tenantId) return;
    const since = new Date(Date.now() - 3 * 3600_000).toISOString();
    const { data, error } = await supabase
      .from("print_jobs")
      .select("id, label, last_error, created_at, attempts")
      .eq("restaurant_id", tenantId)
      .eq("status", "error")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(20);
    if (!error) setFailed((data ?? []) as Job[]);
  }

  useEffect(() => {
    if (!tenantId) return;
    load();
    const ch = supabase
      .channel(`print-alerts-${tenantId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "print_jobs", filter: `restaurant_id=eq.${tenantId}` }, (payload) => {
        const row = payload.new as Partial<Job> & { status?: string };
        // Avisa solo en el primer fallo de cada trabajo (los reintentos no repiten el aviso)
        if (row.status === "error" && row.attempts === 1) {
          toast.error(`No se imprimió: ${row.label ?? "trabajo"}`, {
            description: row.last_error ?? undefined,
            duration: 10_000,
            action: { label: "Ver", onClick: () => setOpen(true) },
          });
        }
        load();
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  async function retry(j: Job) {
    const r = await retryPrintJob(j.id);
    if (r && !r.failed.length) toast.success("Impreso");
    else toast.error(r?.failed[0]?.error ?? "Sigue sin imprimir");
    load();
  }

  if (!failed.length) return null;
  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title={`${failed.length} impresión(es) fallida(s)`}
        className="flex h-9 items-center gap-1.5 rounded-lg bg-destructive/10 px-2.5 text-sm font-medium text-destructive hover:bg-destructive/15"
      >
        <PrinterIcon className="h-4 w-4" />
        <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[11px] font-bold text-white">{failed.length}</span>
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-50 w-80 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-xl">
          <p className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">No se pudo imprimir</p>
          <ul className="max-h-80 divide-y overflow-y-auto">
            {failed.map((j) => (
              <li key={j.id} className="flex items-center gap-2 px-3 py-2.5">
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-sm font-medium">{j.label ?? "Impresión"}</span>
                  <span className="block truncate text-xs text-muted-foreground">{j.last_error}</span>
                </span>
                <button type="button" onClick={() => retry(j)} className="h-8 shrink-0 rounded-lg border px-2 text-xs font-medium hover:bg-muted">
                  Reintentar
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
