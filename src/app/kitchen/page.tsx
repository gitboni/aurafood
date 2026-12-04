"use client";

import { OpsNav } from "@/components/ops-nav";

import { useEffect, useState, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import { Order, OrderItem } from "@/lib/types";
import {
  ChefHat,
  Clock,
  CheckCircle2,
  RefreshCw,
  Volume2,
  VolumeX,
  Loader2,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { CancelDialog } from "@/components/cancel-dialog";
import { ManagerPinDialog } from "@/components/manager-pin-dialog";
import { LowStockAlert } from "@/components/low-stock-alert";
import { autoPrintEscPos, buildKitchenTicket, pairPrinter } from "@/lib/escpos";
import { printKitchenOrder } from "@/lib/print/client";
import { mesaLabel } from "@/lib/table-label";
import { Printer } from "lucide-react";
import { toast } from "sonner";
import { useTenantId } from "@/lib/tenant-client";

function playNotificationSound() {
  try {
    const ctx = new (window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 800;
    gain.gain.value = 0.3;
    osc.start();
    osc.stop(ctx.currentTime + 0.2);
    setTimeout(() => {
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.frequency.value = 1000;
      gain2.gain.value = 0.3;
      osc2.start();
      osc2.stop(ctx.currentTime + 0.2);
    }, 250);
  } catch {}
}

export default function KitchenPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [cancelTarget, setCancelTarget] = useState<string | null>(null);
  const [pinTarget, setPinTarget] = useState<string | null>(null);
  const [autoPrint, setAutoPrint] = useState(false);
  const [netKitchen, setNetKitchen] = useState(false);
  const prevCountRef = useRef(0);
  // Ref so the realtime callback always reads the latest value without re-subscribing
  const soundEnabledRef = useRef(true);
  const autoPrintRef = useRef(false);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const firstLoadRef = useRef(true);
  const [, forceTick] = useState(0);
  const supabase = createClient();
  const { tenantId } = useTenantId();

  // Re-render every 30s so ticket-aging colors stay current
  useEffect(() => {
    const id = setInterval(() => forceTick((n) => n + 1), 30000);
    return () => clearInterval(id);
  }, []);

  function toggleSound() {
    const next = !soundEnabled;
    soundEnabledRef.current = next;
    setSoundEnabled(next);
  }

  // Average prep time today (created_at → updated_at on delivered orders)
  const [avgPrepMin, setAvgPrepMin] = useState<number | null>(null);

  async function loadAvgPrep() {
    if (!tenantId) return;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const { data } = await supabase
      .from("orders")
      .select("created_at, updated_at")
      .eq("restaurant_id", tenantId)
      .eq("status", "delivered")
      .gte("created_at", today.toISOString());
    if (!data || data.length === 0) { setAvgPrepMin(null); return; }
    const mins = data
      .map((o) => (new Date(o.updated_at).getTime() - new Date(o.created_at).getTime()) / 60000)
      .filter((m) => m > 0 && m < 24 * 60);
    if (mins.length === 0) { setAvgPrepMin(null); return; }
    setAvgPrepMin(mins.reduce((a, b) => a + b, 0) / mins.length);
  }

  async function loadOrders() {
    if (!tenantId) return;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const { data } = await supabase
      .from("orders")
      .select("*, order_items(*)")
      .eq("restaurant_id", tenantId)
      .in("status", ["pending", "preparing", "ready"])
      .gte("created_at", today.toISOString())
      .order("created_at", { ascending: true });

    loadAvgPrep();

    if (data) {
      if (data.length > prevCountRef.current && prevCountRef.current > 0 && soundEnabledRef.current) {
        playNotificationSound();
        toast.info("🔔 ¡Nuevo pedido!");
      }
      prevCountRef.current = data.length;

      // Auto-print newly-arrived orders (skip the very first load)
      const newOnes = data.filter((o) => !seenIdsRef.current.has(o.id));
      data.forEach((o) => seenIdsRef.current.add(o.id));
      if (!firstLoadRef.current && autoPrintRef.current && newOnes.length > 0) {
        for (const o of newOnes) {
          const ok = await autoPrintEscPos(buildKitchenTicket(o));
          if (!ok) {
            toast.error("No se pudo imprimir — conecta la impresora", { duration: 5000 });
            break;
          }
        }
      }
      firstLoadRef.current = false;
      setOrders(data);
    }
    setLoading(false);
  }

  useEffect(() => {
    if (!tenantId) return;
    // Con impresoras de red imprime el servidor; la impresión USB de esta
    // pantalla solo se usa si no hay ninguna (así no sale doble).
    Promise.all([
      supabase.from("settings").select("auto_print_kitchen").eq("restaurant_id", tenantId).maybeSingle(),
      supabase.from("printers").select("id").eq("restaurant_id", tenantId).eq("active", true).eq("prints_kitchen", true).limit(1),
    ]).then(([{ data }, { data: net }]) => {
      const hasNet = !!net?.length;
      const on = !!data?.auto_print_kitchen && !hasNet;
      autoPrintRef.current = on;
      setAutoPrint(on);
      setNetKitchen(hasNet);
    });

    loadOrders();

    const channel = supabase
      .channel(`kitchen-orders-${tenantId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "orders",
          filter: `restaurant_id=eq.${tenantId}`,
        },
        () => loadOrders()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  async function updateStatus(orderId: string, newStatus: string) {
    if (!tenantId) return;
    const { error } = await supabase
      .from("orders")
      .update({ status: newStatus })
      .eq("id", orderId)
      .eq("restaurant_id", tenantId);

    if (error) {
      toast.error("Error al actualizar");
    } else {
      const labels: Record<string, string> = {
        preparing: "Preparando",
        ready: "Listo",
        delivered: "Entregado",
        cancelled: "Cancelado",
      };
      toast.success(`Orden → ${labels[newStatus] || newStatus}`);
      loadOrders();
    }
  }

  async function confirmCancel(reason: string) {
    if (!cancelTarget || !tenantId) return;
    const { error } = await supabase
      .from("orders")
      .update({ status: "cancelled", cancel_reason: reason || "Sin motivo" })
      .eq("id", cancelTarget)
      .eq("restaurant_id", tenantId);
    if (error) toast.error("Error al cancelar");
    else {
      toast.success("Orden cancelada");
      loadOrders();
    }
    setCancelTarget(null);
  }

  function timeSince(dateStr: string) {
    const diff = Math.floor((Date.now() - new Date(dateStr).getTime()) / 60000);
    if (diff < 1) return "Ahora";
    if (diff < 60) return `${diff}m`;
    return `${Math.floor(diff / 60)}h ${diff % 60}m`;
  }

  const pending = orders.filter((o) => o.status === "pending");
  const preparing = orders.filter((o) => o.status === "preparing");
  const ready = orders.filter((o) => o.status === "ready");

  return (
    <div className="dark min-h-screen bg-background text-foreground">
      <header className="bg-card border-b border-border px-6 py-3 flex flex-wrap items-center gap-4">
        <OpsNav showTheme={false} />
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/15 text-primary"><ChefHat className="h-5 w-5" /></span>
        <h1 className="font-display text-2xl font-medium tracking-tight">Cocina</h1>
        <div className="flex-1" />
        <LowStockAlert />
        <div className="flex gap-4 text-sm items-center">
          {avgPrepMin != null && (
            <span className="text-muted-foreground bg-muted px-2 py-0.5 rounded">
              ⌀ {Math.round(avgPrepMin)}m prep
            </span>
          )}
          <span className="text-warning">● {pending.length} Pendientes</span>
          <span className="text-info">● {preparing.length} Preparando</span>
          <span className="text-success">● {ready.length} Listos</span>
        </div>
        {autoPrint && (
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              const ok = await pairPrinter();
              toast[ok ? "success" : "error"](ok ? "Impresora conectada" : "No se conectó");
            }}
            className="border-border text-foreground hover:bg-muted"
            title="Conectar impresora térmica (una vez)"
          >
            <Printer className="h-4 w-4" />
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={toggleSound}
          className="border-border text-foreground hover:bg-muted"
        >
          {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={loadOrders}
          className="border-border text-foreground hover:bg-muted"
        >
          <RefreshCw className="h-4 w-4 mr-1" /> Actualizar
        </Button>
      </header>

      {loading ? (
        <div className="flex items-center justify-center h-[calc(100vh-73px)]">
          <Loader2 className="h-8 w-8 animate-spin text-success" />
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-4 p-4 h-[calc(100vh-73px)]">
          <div className="space-y-3 overflow-y-auto">
            <h2 className="text-base font-semibold uppercase tracking-wide text-warning flex items-center gap-2 sticky top-0 z-10 bg-background/95 backdrop-blur py-2">
              <Clock className="h-5 w-5" /> Pendientes ({pending.length})
            </h2>
            {pending.length === 0 && (
              <div className="rounded-xl border border-dashed border-border/70 px-4 py-10 text-center text-sm text-muted-foreground">Sin pedidos nuevos</div>
            )}
            {pending.map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                color="border-warning/60"
                timeSince={timeSince}
                onCancel={() => setPinTarget(order.id)}
                onReprint={netKitchen ? () => printKitchenOrder(order.id, true) : undefined}
                actions={
                  <Button
                    className="w-full bg-info hover:bg-info/90 transition-transform hover:scale-105"
                    onClick={() => updateStatus(order.id, "preparing")}
                  >
                    Empezar a Preparar
                  </Button>
                }
              />
            ))}
          </div>

          <div className="space-y-3 overflow-y-auto">
            <h2 className="text-base font-semibold uppercase tracking-wide text-info flex items-center gap-2 sticky top-0 z-10 bg-background/95 backdrop-blur py-2">
              <RefreshCw className="h-5 w-5" /> Preparando ({preparing.length})
            </h2>
            {preparing.length === 0 && (
              <div className="rounded-xl border border-dashed border-border/70 px-4 py-10 text-center text-sm text-muted-foreground">Nada en preparación</div>
            )}
            {preparing.map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                color="border-info/60"
                timeSince={timeSince}
                onCancel={() => setPinTarget(order.id)}
                onReprint={netKitchen ? () => printKitchenOrder(order.id, true) : undefined}
                actions={
                  <Button
                    className="w-full bg-success hover:bg-success/90 transition-transform hover:scale-105"
                    onClick={() => updateStatus(order.id, "ready")}
                  >
                    ¡Listo!
                  </Button>
                }
              />
            ))}
          </div>

          <div className="space-y-3 overflow-y-auto">
            <h2 className="text-base font-semibold uppercase tracking-wide text-success flex items-center gap-2 sticky top-0 z-10 bg-background/95 backdrop-blur py-2">
              <CheckCircle2 className="h-5 w-5" /> Listos ({ready.length})
            </h2>
            {ready.length === 0 && (
              <div className="rounded-xl border border-dashed border-border/70 px-4 py-10 text-center text-sm text-muted-foreground">Nada listo para entregar</div>
            )}
            {ready.map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                color="border-success/60"
                timeSince={timeSince}
                onCancel={() => setPinTarget(order.id)}
                actions={
                  <div className="space-y-2">
                    {order.customer_phone && (
                      <Button
                        className="w-full bg-success hover:bg-success/90 text-success-foreground"
                        onClick={() => {
                          const phone = (order.customer_phone || "").replace(/\D/g, "");
                          const msg = encodeURIComponent(
                            `Hola${order.customer_name ? ` ${order.customer_name}` : ""}, tu pedido #${order.order_number} está listo. ¡Buen provecho!`
                          );
                          window.open(`https://wa.me/${phone}?text=${msg}`, "_blank");
                        }}
                      >
                        💬 Avisar por WhatsApp
                      </Button>
                    )}
                    <Button
                      className="w-full bg-muted text-foreground hover:bg-muted/80 transition-transform hover:scale-105"
                      onClick={() => updateStatus(order.id, "delivered")}
                    >
                      Entregado
                    </Button>
                  </div>
                }
              />
            ))}
          </div>
        </div>
      )}

      {pinTarget && (
        <ManagerPinDialog
          action="cancelar orden"
          onSuccess={() => {
            setCancelTarget(pinTarget);
            setPinTarget(null);
          }}
          onClose={() => setPinTarget(null)}
        />
      )}

      {cancelTarget && (
        <CancelDialog
          onConfirm={confirmCancel}
          onClose={() => setCancelTarget(null)}
        />
      )}
    </div>
  );
}

function OrderCard({
  order,
  color,
  timeSince,
  onCancel,
  onReprint,
  actions,
}: {
  order: Order;
  color: string;
  timeSince: (d: string) => string;
  onCancel: () => void;
  /** Reimprimir la comanda en la impresora de red (si hay) */
  onReprint?: () => void;
  actions: React.ReactNode;
}) {
  // Ticket aging: glanceable priority cue (gris <5m · ámbar 5-10m · rojo >10m)
  const ageMin = Math.floor((Date.now() - new Date(order.created_at).getTime()) / 60000);
  const ageClass =
    ageMin >= 10
      ? "border-destructive/60 text-destructive bg-destructive/30 animate-pulse"
      : ageMin >= 5
      ? "border-warning/60 text-warning bg-warning/20"
      : "border-border text-muted-foreground";

  return (
    <Card className={`bg-card border-l-4 ${color} text-white transition-all duration-300 hover:scale-[1.02] hover:shadow-lg hover:shadow-black/20 animate-in fade-in slide-in-from-bottom-2`}>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-2xl font-bold">#{order.order_number}</CardTitle>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className={ageClass}>
              {timeSince(order.created_at)}
            </Badge>
            {onReprint && (
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-muted"
                onClick={onReprint}
                title="Reimprimir comanda"
              >
                <Printer className="h-4 w-4" />
              </Button>
            )}
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7 text-destructive hover:text-destructive hover:bg-destructive/30"
              onClick={onCancel}
              title="Cancelar orden"
            >
              <XCircle className="h-4 w-4" />
            </Button>
          </div>
        </div>
        <div className="flex gap-2 text-sm text-muted-foreground">
          {order.customer_name && <span>{order.customer_name}</span>}
          {order.customer_table && <span>{mesaLabel(order.customer_table)}</span>}
          <Badge
            variant="outline"
            className={`text-xs ${
              order.source === "qr"
                ? "border-primary/60 text-primary"
                : "border-warning/60 text-warning"
            }`}
          >
            {order.source === "qr" ? "QR" : "POS"}
          </Badge>
          {order.order_type && order.order_type !== "dine_in" && (
            <Badge variant="outline" className="text-xs border-info/60 text-info">
              {order.order_type === "takeout" ? "🥡 Llevar" : "🛵 Delivery"}
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {order.order_items?.map((item: OrderItem) => (
          <div key={item.id} className="flex justify-between text-sm">
            <span>
              <span className="font-bold text-warning">{item.quantity}x</span>{" "}
              {item.product_name}
            </span>
            {item.notes && (
              <span className="text-xs text-warning italic">({item.notes})</span>
            )}
          </div>
        ))}
        {order.notes && (
          <p className="text-xs text-warning bg-warning/30 p-2 rounded mt-2">
            📝 {order.notes}
          </p>
        )}
        <div className="pt-2 space-y-2">
          {actions}
        </div>
      </CardContent>
    </Card>
  );
}
