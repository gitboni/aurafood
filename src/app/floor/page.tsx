"use client";

import { OpsNav } from "@/components/ops-nav";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { FloorTable, Order } from "@/lib/types";
import {
  MapPin, RefreshCw, Loader2, Settings,
} from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { useTenantId } from "@/lib/tenant-client";

const GRID_COLS = 12;
const GRID_ROWS = 8;
const CELL = 72; // px per cell on the floor view (larger than admin)

type TableStatus = "free" | "occupied" | "ready" | "attention";

const STATUS_STYLE: Record<TableStatus, { bg: string; ring: string; label: string; dot: string }> = {
  free:      { bg: "bg-muted text-muted-foreground dark:bg-muted dark:text-muted-foreground",
               ring: "ring-border dark:ring-border", label: "Libre", dot: "bg-muted-foreground/30" },
  occupied:  { bg: "bg-info text-info-foreground",
               ring: "ring-info/40", label: "Ocupada", dot: "bg-info/70" },
  ready:     { bg: "bg-success text-white animate-pulse",
               ring: "ring-success/40", label: "Lista para servir", dot: "bg-success/70" },
  attention: { bg: "bg-destructive text-white animate-pulse",
               ring: "ring-destructive/40", label: "Necesita atención", dot: "bg-destructive/70" },
};

export default function FloorPage() {
  const [tables, setTables] = useState<FloorTable[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);

  const supabase = createClient();
  const router = useRouter();
  const { tenantId } = useTenantId();

  async function load() {
    if (!tenantId) return;
    const [tRes, oRes] = await Promise.all([
      supabase.from("floor_tables").select("*").eq("restaurant_id", tenantId).eq("active", true).order("sort_order"),
      supabase.from("orders")
        .select("id, order_number, customer_table, status, created_at, total")
        .eq("restaurant_id", tenantId)
        .in("status", ["pending", "preparing", "ready"])
        .gte("created_at", new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString())
        .order("created_at", { ascending: true }),
    ]);
    if (tRes.data) setTables(tRes.data);
    if (oRes.data) setOrders(oRes.data as Order[]);
    setLoading(false);
  }

  useEffect(() => {
    if (!tenantId) return;
    load();
    const channel = supabase
      .channel(`floor-orders-${tenantId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "orders",
          filter: `restaurant_id=eq.${tenantId}`,
        },
        () => load()
      )
      .subscribe();
    return () => { supabase.removeChannel(channel); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  function statusFor(table: FloorTable): { status: TableStatus; activeOrders: Order[] } {
    const tableOrders = orders.filter((o) => o.customer_table === table.name);
    if (tableOrders.length === 0) return { status: "free", activeOrders: [] };

    const hasReady = tableOrders.some((o) => o.status === "ready");
    const oldest = Math.min(...tableOrders.map((o) => Date.now() - new Date(o.created_at).getTime()));
    const oldestMin = oldest / 60000;

    if (oldestMin > 30) return { status: "attention", activeOrders: tableOrders };
    if (hasReady) return { status: "ready", activeOrders: tableOrders };
    return { status: "occupied", activeOrders: tableOrders };
  }

  // Stats
  const free = tables.filter((t) => statusFor(t).status === "free").length;
  const occupied = tables.filter((t) => statusFor(t).status === "occupied").length;
  const ready = tables.filter((t) => statusFor(t).status === "ready").length;
  const attention = tables.filter((t) => statusFor(t).status === "attention").length;

  function openTable(t: FloorTable) {
    // Send the user to POS with the table pre-set via query param
    router.push(`/pos?mesa=${encodeURIComponent(t.name)}`);
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-20 bg-card/95 backdrop-blur border-b px-6 py-3 flex flex-wrap items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><MapPin className="h-[18px] w-[18px]" /></span>
        <h1 className="font-display text-2xl font-medium tracking-tight">Salón</h1>
        <div className="flex-1" />
        <div className="hidden md:flex items-center gap-3 text-sm">
          <span className="flex items-center gap-1.5 text-muted-foreground"><span className="h-2.5 w-2.5 rounded-full bg-muted-foreground/30" /> {free} Libres</span>
          <span className="flex items-center gap-1.5 text-info"><span className="h-2.5 w-2.5 rounded-full bg-info" /> {occupied} Ocupadas</span>
          <span className="flex items-center gap-1.5 text-success"><span className="h-2.5 w-2.5 rounded-full bg-success" /> {ready} Listas</span>
          {attention > 0 && (
            <span className="flex items-center gap-1.5 text-destructive font-bold"><span className="h-2.5 w-2.5 rounded-full bg-destructive" /> {attention} ⚠</span>
          )}
        </div>
        <Link href="/admin/tables"><Button variant="outline" size="sm"><Settings className="h-4 w-4 mr-1" /> Editar mapa</Button></Link>
        <Button variant="ghost" size="icon" onClick={load} title="Actualizar"><RefreshCw className="h-4 w-4" /></Button>
        <OpsNav />
      </header>

      <div className="p-6">
        {loading ? (
          <div className="flex items-center justify-center h-[60vh]">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          </div>
        ) : tables.length === 0 ? (
          <Card className="max-w-md mx-auto mt-12">
            <CardContent className="p-8 text-center space-y-3">
              <MapPin className="h-12 w-12 mx-auto text-muted-foreground opacity-50" />
              <p className="font-semibold">No has configurado mesas todavía</p>
              <Link href="/admin/tables">
                <Button>Configurar mesas</Button>
              </Link>
            </CardContent>
          </Card>
        ) : (
          <div className="flex flex-col lg:flex-row gap-6">
            {/* Floor map */}
            <div className="flex-1 overflow-x-auto">
              <div
                className="relative bg-card rounded-xl border shadow-sm mx-auto"
                style={{
                  width: GRID_COLS * CELL,
                  height: GRID_ROWS * CELL,
                  backgroundImage:
                    "linear-gradient(to right, rgba(0,0,0,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(0,0,0,0.04) 1px, transparent 1px)",
                  backgroundSize: `${CELL}px ${CELL}px`,
                }}
              >
                {tables.map((t) => {
                  const { status, activeOrders } = statusFor(t);
                  const s = STATUS_STYLE[status];
                  const w = t.shape === "rect" ? CELL * 2 - 6 : CELL - 6;
                  const h = CELL - 6;
                  const rounded = t.shape === "round" ? "rounded-full" : "rounded-lg";
                  const totalAmt = activeOrders.reduce((s, o) => s + Number(o.total || 0), 0);
                  return (
                    <button
                      key={t.id}
                      onClick={() => openTable(t)}
                      className={`absolute ${rounded} ${s.bg} ring-2 ${s.ring} ring-offset-2 ring-offset-background flex flex-col items-center justify-center cursor-pointer shadow-sm hover:shadow-xl hover:scale-105 transition-all`}
                      style={{ left: t.x * CELL + 3, top: t.y * CELL + 3, width: w, height: h }}
                      title={`${t.name} · ${s.label}`}
                    >
                      <span className="text-sm font-bold leading-tight">{t.name}</span>
                      {activeOrders.length === 0 ? (
                        <span className="text-[11px] opacity-80">{t.seats}p</span>
                      ) : (
                        <span className="text-[11px] opacity-90">${totalAmt.toFixed(0)}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Side panel with summary + legend */}
            <div className="w-full lg:w-72 shrink-0 space-y-3">
              <Card>
                <CardContent className="p-4 space-y-2">
                  <p className="font-bold text-sm">Leyenda</p>
                  {(Object.keys(STATUS_STYLE) as TableStatus[]).map((k) => (
                    <div key={k} className="flex items-center gap-2 text-sm">
                      <span className={`h-3 w-3 rounded-full ${STATUS_STYLE[k].dot}`} />
                      <span>{STATUS_STYLE[k].label}</span>
                    </div>
                  ))}
                </CardContent>
              </Card>

              {ready > 0 && (
                <Card className="border-success/30 bg-success/10 dark:bg-success/30">
                  <CardContent className="p-4">
                    <p className="font-bold text-success dark:text-success text-sm">🟢 Listas para servir</p>
                    <div className="mt-2 space-y-1">
                      {tables.filter(t => statusFor(t).status === "ready").map(t => (
                        <Badge key={t.id} variant="outline" className="border-success/60 text-success dark:text-success mr-1">
                          {t.name}
                        </Badge>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              )}

              {attention > 0 && (
                <Card className="border-destructive/30 bg-destructive/10 dark:bg-destructive/30">
                  <CardContent className="p-4">
                    <p className="font-bold text-destructive dark:text-destructive text-sm">⚠ Llevan +30 min</p>
                    <div className="mt-2 space-y-1">
                      {tables.filter(t => statusFor(t).status === "attention").map(t => (
                        <Badge key={t.id} variant="outline" className="border-destructive/60 text-destructive dark:text-destructive mr-1">
                          {t.name}
                        </Badge>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
