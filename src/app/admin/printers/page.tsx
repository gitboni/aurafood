"use client";

// ============================================================
// Impresoras de red: qué impresora imprime facturas y cuál
// comandas (y de qué categorías: cocina, bar…), prueba de impresión
// y cola de trabajos con reintento.
// ============================================================
import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Pencil, Plus, Printer, RefreshCw, Trash2, Wifi } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { useTenantId } from "@/lib/tenant-client";
import { printTestPage, retryPrintJob } from "@/lib/print/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";

type PrinterRow = {
  id: string;
  name: string;
  host: string;
  port: number;
  paper_width: number;
  prints_receipts: boolean;
  prints_kitchen: boolean;
  category_ids: string[] | null;
  open_drawer: boolean;
  beep: boolean;
  active: boolean;
};

type Job = {
  id: string;
  printer_id: string | null;
  kind: string;
  label: string | null;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
  printed_at: string | null;
};

const EMPTY: Omit<PrinterRow, "id"> = {
  name: "",
  host: "",
  port: 9100,
  paper_width: 80,
  prints_receipts: false,
  prints_kitchen: true,
  category_ids: null,
  open_drawer: false,
  beep: false,
  active: true,
};

const IP_RE = /^(10|127|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}(\.\d{1,3})?$/;
const validIp = (h: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h) && IP_RE.test(h) && h.split(".").every((n) => Number(n) <= 255);

const STATUS: Record<string, { label: string; cls: string }> = {
  done: { label: "Impreso", cls: "bg-success/15 text-success" },
  error: { label: "Falló", cls: "bg-destructive/10 text-destructive" },
  queued: { label: "En cola", cls: "bg-warning/15 text-warning-foreground dark:text-warning" },
  printing: { label: "Imprimiendo", cls: "bg-info/15 text-info" },
};

function Check({ checked, onChange, children, hint }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 hover:bg-muted/50">
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--primary)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="leading-tight">
        <span className="text-sm font-medium">{children}</span>
        {hint && <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}

export default function PrintersPage() {
  const supabase = createClient();
  const { tenantId } = useTenantId();
  const [printers, setPrinters] = useState<PrinterRow[]>([]);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<(Omit<PrinterRow, "id"> & { id?: string }) | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<PrinterRow | null>(null);

  async function load() {
    if (!tenantId) return;
    const [{ data: p }, { data: c }, { data: j }] = await Promise.all([
      supabase.from("printers").select("*").eq("restaurant_id", tenantId).order("created_at"),
      supabase.from("categories").select("id, name").eq("restaurant_id", tenantId).order("sort_order"),
      supabase.from("print_jobs").select("id, printer_id, kind, label, status, attempts, last_error, created_at, printed_at")
        .eq("restaurant_id", tenantId).order("created_at", { ascending: false }).limit(30),
    ]);
    setPrinters((p ?? []) as PrinterRow[]);
    setCategories((c ?? []) as { id: string; name: string }[]);
    setJobs((j ?? []) as Job[]);
    setLoading(false);
  }

  useEffect(() => {
    if (!tenantId) return;
    load();
    const ch = supabase
      .channel(`print-jobs-admin-${tenantId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "print_jobs", filter: `restaurant_id=eq.${tenantId}` }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  async function save() {
    if (!editing || !tenantId) return;
    const host = editing.host.trim();
    if (!editing.name.trim()) { toast.error("Ponle un nombre (ej.: Caja, Cocina, Bar)"); return; }
    if (!validIp(host)) { toast.error("Escribe la IP de la impresora, por ejemplo 192.168.1.50"); return; }
    if (!editing.prints_receipts && !editing.prints_kitchen) { toast.error("Elige qué imprime: facturas, comandas o ambas"); return; }
    setSaving(true);
    const row = {
      restaurant_id: tenantId,
      name: editing.name.trim(),
      host,
      port: Number(editing.port) || 9100,
      paper_width: editing.paper_width === 58 ? 58 : 80,
      prints_receipts: editing.prints_receipts,
      prints_kitchen: editing.prints_kitchen,
      category_ids: editing.prints_kitchen && editing.category_ids?.length ? editing.category_ids : null,
      open_drawer: editing.prints_receipts && editing.open_drawer,
      beep: editing.prints_kitchen && editing.beep,
      active: editing.active,
    };
    const { error } = editing.id
      ? await supabase.from("printers").update(row).eq("id", editing.id)
      : await supabase.from("printers").insert(row);
    setSaving(false);
    if (error) { toast.error(error.message || "No se pudo guardar"); return; }
    toast.success("Impresora guardada");
    setEditing(null);
    load();
  }

  async function test(p: PrinterRow) {
    setTesting(p.id);
    const r = await printTestPage(p.id);
    setTesting(null);
    const f = r?.failed?.[0];
    if (r && !f) toast.success(`${p.name}: prueba impresa`);
    else if (f) toast.error(`${p.name}: ${f.error ?? "no imprimió"}`, { duration: 9000 });
    load();
  }

  async function remove(p: PrinterRow) {
    const { error } = await supabase.from("printers").delete().eq("id", p.id);
    if (error) toast.error("No se pudo eliminar");
    else toast.success("Impresora eliminada");
    setToDelete(null);
    load();
  }

  async function retry(j: Job) {
    const r = await retryPrintJob(j.id);
    const f = r?.failed?.[0];
    if (r && !f) toast.success("Impreso");
    else toast.error(f?.error ?? "Sigue sin imprimir");
    load();
  }

  const printerName = (id: string | null) => printers.find((p) => p.id === id)?.name ?? "—";
  const catNames = (ids: string[] | null) =>
    !ids?.length ? "Todo el menú" : ids.map((id) => categories.find((c) => c.id === id)?.name).filter(Boolean).join(", ");
  const lastJob = (p: PrinterRow) => jobs.find((j) => j.printer_id === p.id && (j.status === "done" || j.status === "error"));

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-14 lg:top-0 z-20 flex flex-wrap items-center gap-3 border-b bg-background/85 px-6 py-4 backdrop-blur supports-[backdrop-filter]:bg-background/70">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><Printer className="h-[18px] w-[18px]" /></span>
        <div>
          <h1 className="font-display text-2xl font-medium tracking-tight">Impresoras</h1>
          <p className="text-xs text-muted-foreground">Facturas en caja y comandas en cocina o bar, por la red del local</p>
        </div>
        <div className="flex-1" />
        <Button onClick={() => setEditing({ ...EMPTY, name: printers.length ? "" : "Caja", prints_receipts: !printers.length, open_drawer: !printers.length })}>
          <Plus className="mr-1.5 h-4 w-4" /> Agregar impresora
        </Button>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 p-6">
        {loading ? (
          <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
        ) : (
          <>
            {printers.length === 0 && (
              <div className="rounded-xl border border-dashed p-8 text-center">
                <Printer className="mx-auto h-10 w-10 text-muted-foreground" />
                <p className="mt-3 font-medium">Aún no hay impresoras de red</p>
                <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
                  Agrega la de caja (facturas) y la de cocina (comandas). Si tienes bar, agrega otra solo con las categorías de bebidas.
                </p>
              </div>
            )}

            <div className="grid gap-4 md:grid-cols-2">
              {printers.map((p) => {
                const last = lastJob(p);
                return (
                  <div key={p.id} className={`rounded-xl border bg-card p-4 ${p.active ? "" : "opacity-60"}`}>
                    <div className="flex items-start gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted"><Printer className="h-5 w-5" /></span>
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold">{p.name}{!p.active && <span className="ml-2 text-xs font-normal text-muted-foreground">(desactivada)</span>}</p>
                        <p className="flex items-center gap-1 text-xs text-muted-foreground"><Wifi className="h-3 w-3" /> {p.host}:{p.port} · papel {p.paper_width} mm</p>
                      </div>
                      <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setEditing({ ...p })} title="Editar"><Pencil className="h-4 w-4" /></Button>
                      <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive hover:text-destructive" onClick={() => setToDelete(p)} title="Eliminar"><Trash2 className="h-4 w-4" /></Button>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
                      {p.prints_receipts && <span className="rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">Facturas{p.open_drawer ? " + gaveta" : ""}</span>}
                      {p.prints_kitchen && <span className="rounded-full bg-info/15 px-2 py-0.5 font-medium text-info">Comandas: {catNames(p.category_ids)}</span>}
                    </div>
                    <div className="mt-3 flex items-center gap-2">
                      {last ? (
                        last.status === "done"
                          ? <span className="flex items-center gap-1 text-xs text-success"><CheckCircle2 className="h-3.5 w-3.5" /> Imprimió {new Date(last.printed_at ?? last.created_at).toLocaleTimeString("es-DO", { hour: "2-digit", minute: "2-digit" })}</span>
                          : <span className="flex min-w-0 items-center gap-1 text-xs text-destructive"><AlertTriangle className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{last.last_error}</span></span>
                      ) : <span className="text-xs text-muted-foreground">Sin impresiones todavía</span>}
                      <div className="flex-1" />
                      <Button size="sm" variant="outline" disabled={testing === p.id || !p.active} onClick={() => test(p)}>
                        {testing === p.id ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Printer className="mr-1.5 h-4 w-4" />} Probar
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="rounded-xl border bg-card">
              <div className="flex items-center gap-2 border-b px-4 py-3">
                <p className="text-sm font-semibold">Últimas impresiones</p>
                <span className="text-xs text-muted-foreground">Lo que falla se reintenta solo durante 30 minutos</span>
                <div className="flex-1" />
                <Button size="sm" variant="ghost" onClick={load}><RefreshCw className="h-4 w-4" /></Button>
              </div>
              {jobs.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-muted-foreground">Todavía no se ha impreso nada.</p>
              ) : (
                <ul className="divide-y">
                  {jobs.map((j) => {
                    const st = STATUS[j.status] ?? STATUS.queued;
                    return (
                      <li key={j.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                        <span className="w-12 shrink-0 text-xs tabular-nums text-muted-foreground">
                          {new Date(j.created_at).toLocaleTimeString("es-DO", { hour: "2-digit", minute: "2-digit" })}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{j.label ?? j.kind}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {printerName(j.printer_id)}{j.status === "error" && j.last_error ? ` · ${j.last_error}` : ""}{j.attempts > 1 ? ` · ${j.attempts} intentos` : ""}
                          </span>
                        </span>
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>{st.label}</span>
                        {j.status === "error" && (
                          <Button size="sm" variant="outline" className="h-7" onClick={() => retry(j)}>Reintentar</Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="rounded-xl border bg-muted/40 p-4 text-sm text-muted-foreground">
              <p className="font-medium text-foreground">Cómo encontrar la IP de la impresora</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5">
                <li>Apágala, mantén presionado el botón <b>FEED</b> y enciéndela: imprime una hoja de configuración con su IP (por ejemplo 192.168.1.50).</li>
                <li>La impresora debe estar en la <b>misma red</b> que la computadora donde corre AuraFood. El puerto casi siempre es <b>9100</b>.</li>
                <li>Pide en el router que esa IP sea <b>fija</b> para la impresora; si cambia, deja de imprimir.</li>
              </ul>
            </div>
          </>
        )}
      </main>

      <Dialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
          <DialogTitle>{editing?.id ? "Editar impresora" : "Agregar impresora"}</DialogTitle>
          {editing && (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-3">
                  <Label htmlFor="pr-name">Nombre</Label>
                  <Input id="pr-name" className="mt-1" placeholder="Caja, Cocina, Bar…" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                </div>
                <div className="col-span-2">
                  <Label htmlFor="pr-host">IP</Label>
                  <Input id="pr-host" className="mt-1" inputMode="decimal" placeholder="192.168.1.50" value={editing.host} onChange={(e) => setEditing({ ...editing, host: e.target.value.replace(/[^\d.]/g, "") })} />
                </div>
                <div>
                  <Label htmlFor="pr-port">Puerto</Label>
                  <Input id="pr-port" className="mt-1" inputMode="numeric" value={editing.port} onChange={(e) => setEditing({ ...editing, port: Number(e.target.value.replace(/\D/g, "")) || 0 })} />
                </div>
              </div>

              <div>
                <Label>Ancho del papel</Label>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  {[80, 58].map((w) => (
                    <button key={w} type="button" onClick={() => setEditing({ ...editing, paper_width: w })}
                      className={`rounded-lg border px-3 py-2 text-sm ${editing.paper_width === w ? "border-primary bg-primary/10 font-medium text-primary" : "hover:bg-muted"}`}>
                      {w} mm {w === 80 ? "(el más común)" : "(pequeña)"}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <Label>Qué imprime</Label>
                <Check checked={editing.prints_receipts} onChange={(v) => setEditing({ ...editing, prints_receipts: v })} hint="Al cobrar, la factura sale sola en esta impresora.">
                  Facturas
                </Check>
                {editing.prints_receipts && (
                  <div className="pl-6">
                    <Check checked={editing.open_drawer} onChange={(v) => setEditing({ ...editing, open_drawer: v })} hint="Si la gaveta está conectada a esta impresora, se abre al cobrar en efectivo.">
                      Abrir la gaveta de efectivo
                    </Check>
                  </div>
                )}
                <Check checked={editing.prints_kitchen} onChange={(v) => setEditing({ ...editing, prints_kitchen: v })} hint="Cada pedido nuevo (caja o QR) imprime su comanda aquí, una sola vez.">
                  Comandas
                </Check>
                {editing.prints_kitchen && (
                  <div className="space-y-2 pl-6">
                    <p className="text-xs text-muted-foreground">Categorías que van a esta impresora (sin marcar ninguna: todo el menú)</p>
                    <div className="flex flex-wrap gap-1.5">
                      {categories.map((c) => {
                        const on = editing.category_ids?.includes(c.id) ?? false;
                        return (
                          <button key={c.id} type="button"
                            onClick={() => {
                              const cur = new Set(editing.category_ids ?? []);
                              if (on) cur.delete(c.id); else cur.add(c.id);
                              setEditing({ ...editing, category_ids: cur.size ? [...cur] : null });
                            }}
                            className={`rounded-full border px-3 py-1 text-xs ${on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"}`}>
                            {c.name}
                          </button>
                        );
                      })}
                    </div>
                    <Check checked={editing.beep} onChange={(v) => setEditing({ ...editing, beep: v })} hint="Solo en impresoras con zumbador.">
                      Pitar al imprimir una comanda
                    </Check>
                  </div>
                )}
                <Check checked={editing.active} onChange={(v) => setEditing({ ...editing, active: v })}>
                  Activa
                </Check>
              </div>

              <div className="flex gap-2">
                <Button variant="outline" className="flex-1" onClick={() => setEditing(null)}>Cancelar</Button>
                <Button className="flex-1" onClick={save} disabled={saving}>
                  {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Guardar
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!toDelete}
        title="¿Eliminar impresora?"
        description={toDelete ? `${toDelete.name} (${toDelete.host}) dejará de imprimir. Su historial de impresiones también se borra.` : ""}
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => toDelete && remove(toDelete)}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}
