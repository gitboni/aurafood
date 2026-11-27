"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { AuditEntry } from "@/lib/types";
import { Loader2, History, Search, Filter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useTenantId } from "@/lib/tenant-client";

const ACTION_COLORS: Record<string, string> = {
  create: "bg-success/10 text-success border-success/30",
  update: "bg-info/10 text-info border-info/30",
  delete: "bg-destructive/10 text-destructive border-destructive/30",
  refund: "bg-destructive/10 text-destructive border-destructive/30",
  cancel: "bg-warning/10 text-warning border-warning/30",
};

const ENTITY_LABELS: Record<string, string> = {
  products: "Producto",
  ingredients: "Ingrediente",
  orders: "Orden",
  settings: "Ajustes",
  profiles: "Usuario",
  refunds: "Reembolso",
  cash_movements: "Movimiento de caja",
  shifts: "Turno",
};

const SENSITIVE_ENTITIES = new Set(["orders", "refunds", "cash_movements", "shifts", "settings", "profiles"]);

const ACTION_LABELS: Record<string, string> = {
  create: "Creó",
  update: "Editó",
  delete: "Eliminó",
};

export default function AuditPage() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [search, setSearch] = useState("");
  const [entityFilter, setEntityFilter] = useState<string>("");
  const [actionFilter, setActionFilter] = useState<string>("");
  const [sensitiveOnly, setSensitiveOnly] = useState(false);

  const supabase = createClient();
  const { tenantId } = useTenantId();

  async function load() {
    if (!tenantId) return;
    let q = supabase.from("audit_log").select("*").eq("restaurant_id", tenantId).order("created_at", { ascending: false }).limit(500);
    if (entityFilter) q = q.eq("entity", entityFilter);
    if (actionFilter) q = q.eq("action", actionFilter);
    const { data, error } = await q;
    if (error?.code === "42P01") { setNeedsSetup(true); setLoading(false); return; }
    setEntries(data ?? []);
    setLoading(false);
  }

  useEffect(() => {
    if (tenantId) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityFilter, actionFilter, tenantId]);

  const filtered = search.trim()
    ? entries.filter((e) => {
        const q = search.toLowerCase();
        return (
          (e.user_name ?? "").toLowerCase().includes(q) ||
          (e.entity_id ?? "").toLowerCase().includes(q) ||
          JSON.stringify(e.changes ?? {}).toLowerCase().includes(q)
        );
      })
    : entries;
  const visibleEntries = sensitiveOnly ? filtered.filter((entry) => SENSITIVE_ENTITIES.has(entry.entity)) : filtered;

  function summarize(e: AuditEntry): string {
    const changes = e.changes;
    if (!changes) return "—";
    // Update format: { field: {from, to} }
    if (e.action === "update") {
      const keys = Object.keys(changes).filter((k) => k !== "updated_at" && k !== "created_at");
      if (keys.length === 0) return "Sin cambios visibles";
      return keys
        .slice(0, 3)
        .map((k) => {
          const v = changes[k] as { from?: unknown; to?: unknown };
          const f = v?.from === null || v?.from === undefined ? "∅" : String(v?.from);
          const t = v?.to === null || v?.to === undefined ? "∅" : String(v?.to);
          return `${k}: ${truncate(f)} → ${truncate(t)}`;
        })
        .join(" · ") + (keys.length > 3 ? ` (+${keys.length - 3})` : "");
    }
    // Create/delete: show name if there is one
    const o = changes as Record<string, unknown>;
    return String(o.name ?? o.display_name ?? o.restaurant_name ?? "—");
  }

  function truncate(s: string, n = 30) {
    return s.length > n ? s.slice(0, n) + "…" : s;
  }

  if (loading) return (
    <div className="min-h-screen flex items-center justify-center">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
    </div>
  );

  if (needsSetup) return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 bg-background">
      <History className="h-12 w-12 text-primary" />
      <h2 className="text-xl font-bold">Configura la tabla de auditoría</h2>
      <p className="text-muted-foreground text-center max-w-md">
        Ejecuta <code className="bg-muted px-1 rounded">supabase-ops.sql</code> en Supabase.
      </p>
      <Button onClick={() => { setNeedsSetup(false); setLoading(true); load(); }}>Reintentar</Button>
    </div>
  );

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-14 lg:top-0 z-20 flex flex-wrap items-center gap-3 border-b bg-background/85 px-6 py-4 backdrop-blur supports-[backdrop-filter]:bg-background/70">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><History className="h-[18px] w-[18px]" /></span>
        <h1 className="font-display text-2xl font-medium tracking-tight">Auditoría</h1>
        <div className="flex-1" />
      </header>

      <div className="max-w-5xl mx-auto p-6 space-y-4">
        <Card>
          <CardContent className="p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_auto_auto] gap-3">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input placeholder="Buscar usuario, ID o cambio..."
                  className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
              <div className="flex items-center gap-2">
                <Filter className="h-4 w-4 text-muted-foreground" />
                <select className="h-9 rounded-md border px-2 text-sm"
                  value={entityFilter} onChange={(e) => setEntityFilter(e.target.value)}>
                  <option value="">Todas las entidades</option>
                  {Object.entries(ENTITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <select className="h-9 rounded-md border px-2 text-sm"
                value={actionFilter} onChange={(e) => setActionFilter(e.target.value)}>
                <option value="">Todas las acciones</option>
                <option value="create">Crear</option>
                <option value="update">Editar</option>
                <option value="delete">Eliminar</option>
              </select>
              <Button type="button" variant={sensitiveOnly ? "default" : "outline"} size="sm" onClick={() => setSensitiveOnly((value) => !value)}>
                Cambios sensibles
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-0">
            {visibleEntries.length === 0 ? (
              <p className="text-center text-muted-foreground py-12">Sin registros</p>
            ) : (
              <div className="divide-y">
                {visibleEntries.map((e) => (
                  <div key={e.id} className={`p-3 hover:bg-muted/30 flex items-start gap-3 ${SENSITIVE_ENTITIES.has(e.entity) ? "border-l-2 border-warning/70" : ""}`}>
                    <div className="text-xs text-muted-foreground w-20 shrink-0 pt-0.5 tabular-nums">
                      {new Date(e.created_at).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" })}
                      <div className="text-[11px]">
                        {new Date(e.created_at).toLocaleDateString("es-MX")}
                      </div>
                    </div>
                    <Badge variant="outline" className={`shrink-0 mt-0.5 ${ACTION_COLORS[e.action] ?? ""}`}>
                      {ACTION_LABELS[e.action] ?? e.action}
                    </Badge>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm">
                        <span className="font-semibold">{e.user_name ?? "Sistema"}</span>{" "}
                        <span className="text-muted-foreground">
                          {ACTION_LABELS[e.action]?.toLowerCase() ?? e.action} {ENTITY_LABELS[e.entity] ?? e.entity}
                        </span>
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5 break-words">
                        {summarize(e)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
