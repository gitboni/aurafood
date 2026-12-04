"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Order } from "@/lib/types";
import { Clock, ChefHat, CheckCircle2, PackageCheck, Loader2, Timer, Bell, BellRing, Plus } from "lucide-react";
import { TableService } from "@/components/table-service";
import { getMyCustomer, saveMyCustomer } from "@/lib/my-orders";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

const STATUS_MAP = {
  pending: {
    label: "Pedido Recibido",
    description: "Tu pedido fue recibido y está en cola",
    icon: Clock,
    color: "text-warning",
    bg: "bg-warning/10 dark:bg-warning/15",
    pulse: true,
  },
  preparing: {
    label: "Preparando tu pedido",
    description: "El chef está trabajando en tu orden",
    icon: ChefHat,
    color: "text-info",
    bg: "bg-info/10 dark:bg-info/15",
    pulse: false,
  },
  ready: {
    label: "¡Tu pedido está listo!",
    description: "Pasa a recogerlo",
    icon: CheckCircle2,
    color: "text-success",
    bg: "bg-success/10 dark:bg-success/15",
    pulse: false,
  },
  delivered: {
    label: "Entregado",
    description: "¡Gracias por tu compra!",
    icon: PackageCheck,
    color: "text-muted-foreground",
    bg: "bg-muted",
    pulse: false,
  },
  cancelled: {
    label: "Cancelado",
    description: "Este pedido fue cancelado",
    icon: Clock,
    color: "text-destructive",
    bg: "bg-destructive/10 dark:bg-destructive/15",
    pulse: false,
  },
};

// Aviso sonoro corto (tres tonos). Solo suena si el cliente tocó antes
// "Avisarme cuando esté listo": los navegadores exigen un toque previo.
let audioCtx: AudioContext | null = null;
function unlockAudio() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    audioCtx ??= new Ctx();
    if (audioCtx.state === "suspended") audioCtx.resume();
  } catch { /* sin audio */ }
}
function chime() {
  if (!audioCtx) return;
  const t0 = audioCtx.currentTime;
  [880, 1175, 1568].forEach((f, i) => {
    const osc = audioCtx!.createOscillator();
    const gain = audioCtx!.createGain();
    osc.frequency.value = f;
    gain.gain.setValueAtTime(0.0001, t0 + i * 0.22);
    gain.gain.exponentialRampToValueAtTime(0.3, t0 + i * 0.22 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.22 + 0.2);
    osc.connect(gain).connect(audioCtx!.destination);
    osc.start(t0 + i * 0.22);
    osc.stop(t0 + i * 0.22 + 0.22);
  });
}

export default function OrderTrackingPage() {
  const params = useParams();
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [avgPrepMin, setAvgPrepMin] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const [slug, setSlug] = useState<string | null>(null);
  const [table, setTable] = useState("");
  const [tableToken, setTableToken] = useState<string | null>(null);
  const [alertOn, setAlertOn] = useState(false);
  const prevStatus = useRef<string | null>(null);
  const supabase = createClient();

  async function loadOrder() {
    const { data } = await supabase
      .from("orders")
      .select("*, order_items(*)")
      .eq("id", params.id)
      .single();

    if (data) {
      setOrder(data);
      setTable((t) => t || data.customer_table || (data.restaurant_id ? getMyCustomer(data.restaurant_id).table : ""));
      if (data.restaurant_id) {
        const saved = getMyCustomer(data.restaurant_id);
        if (saved.token && saved.token_at && Date.now() - saved.token_at < 3 * 3600_000) setTableToken(saved.token);
      }
      // El ETA se calcula con las órdenes del MISMO restaurante.
      // El cliente anon no conoce el tenant de antemano, lo sacamos
      // de su propia orden (que sí puede leer por el UUID del link).
      if (data.restaurant_id) {
        loadAvgPrep(data.restaurant_id);
        supabase.from("restaurants").select("slug").eq("id", data.restaurant_id).maybeSingle()
          .then(({ data: r }) => setSlug((r?.slug as string) ?? null));
      }
    }
    setLoading(false);
  }

  // Aviso cuando cocina marca el pedido como listo
  useEffect(() => {
    if (!order) return;
    const before = prevStatus.current;
    prevStatus.current = order.status;
    if (before && before !== "ready" && order.status === "ready") {
      chime();
      try { navigator.vibrate?.([300, 150, 300, 150, 300]); } catch { /* sin vibración */ }
      if (alertOn && typeof Notification !== "undefined" && Notification.permission === "granted" && document.hidden) {
        try { new Notification("¡Tu pedido está listo!", { body: `Pedido #${order.order_number}` }); } catch { /* algunos móviles no lo permiten fuera de un service worker */ }
      }
      const original = document.title;
      document.title = "¡Listo! · Tu pedido";
      const restore = () => { document.title = original; };
      window.addEventListener("focus", restore, { once: true });
      setTimeout(restore, 30_000);
    }
  }, [order, alertOn]);

  async function enableAlert() {
    unlockAudio();
    setAlertOn(true);
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "default") {
        await Notification.requestPermission();
      }
    } catch { /* sin notificaciones: queda el sonido y la vibración */ }
  }

  // Average prep time from the last 20 delivered orders (de este restaurante)
  async function loadAvgPrep(restaurantId: string) {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data } = await supabase
      .from("orders")
      .select("created_at, updated_at")
      .eq("restaurant_id", restaurantId)
      .eq("status", "delivered")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(20);
    if (!data || data.length === 0) { setAvgPrepMin(15); return; } // default 15 min
    const mins = data
      .map((o) => (new Date(o.updated_at).getTime() - new Date(o.created_at).getTime()) / 60000)
      .filter((m) => m > 0 && m < 120);
    if (mins.length === 0) { setAvgPrepMin(15); return; }
    setAvgPrepMin(mins.reduce((a, b) => a + b, 0) / mins.length);
  }

  useEffect(() => {
    loadOrder();
    // Re-render every 30s to update remaining ETA
    const t = setInterval(() => setTick((n) => n + 1), 30000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {

    const channel = supabase
      .channel(`order-${params.id}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "orders",
          filter: `id=eq.${params.id}`,
        },
        (payload) => {
          setOrder((prev) => (prev ? { ...prev, ...payload.new } : prev));
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [params.id]);

  if (loading) {
    return (
      <main className="flex-1 flex items-center justify-center min-h-screen bg-gradient-to-br from-primary/5 to-gold/5">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </main>
    );
  }

  if (!order) {
    return (
      <main className="flex-1 flex items-center justify-center min-h-screen bg-gradient-to-br from-warning/15 to-warning/15 dark:from-background dark:to-background">
        <div className="text-center space-y-4">
          <p className="text-xl font-semibold">Pedido no encontrado</p>
          <Link href="/menu">
            <Button className="bg-primary hover:bg-primary/90">Volver al menú</Button>
          </Link>
        </div>
      </main>
    );
  }

  const status = STATUS_MAP[order.status] || STATUS_MAP.pending;
  const StatusIcon = status.icon;

  // ETA: avg prep − elapsed since order created
  void tick;
  const elapsedMin = (Date.now() - new Date(order.created_at).getTime()) / 60000;
  const remaining = avgPrepMin != null ? Math.max(0, Math.round(avgPrepMin - elapsedMin)) : null;
  const showEta = (order.status === "pending" || order.status === "preparing") && remaining != null;

  return (
    <main className="flex-1 flex flex-col items-center min-h-screen bg-gradient-to-br from-warning/15 to-warning/15 dark:from-background dark:to-background p-6">
      <div className="max-w-md w-full space-y-6">
        <div className="text-center">
          <h1 className="text-xl font-bold">🍽️ AuraFood</h1>
          <p className="text-sm text-muted-foreground">Seguimiento de pedido</p>
        </div>

        {/* Status Card */}
        <Card className={`${status.bg} border-none`}>
          <CardContent className="flex flex-col items-center py-8 space-y-4">
            <div className={`${status.color} ${status.pulse ? "animate-pulse" : ""}`}>
              <StatusIcon className="h-16 w-16" />
            </div>
            <div className="text-center">
              <h2 className={`text-2xl font-bold ${status.color}`}>{status.label}</h2>
              <p className="text-muted-foreground mt-1">
                {order.status === "ready" && order.customer_table ? "Te lo llevamos a la mesa" : status.description}
              </p>
            </div>
            <div className="text-4xl font-bold">#{order.order_number}</div>
          </CardContent>
        </Card>

        {/* ETA */}
        {showEta && (
          <Card className="bg-white/70 dark:bg-background backdrop-blur border-warning/30 dark:border-border">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                <Timer className="h-5 w-5 text-primary" />
              </div>
              <div className="flex-1">
                <p className="text-xs text-muted-foreground uppercase tracking-wider font-medium">Tiempo estimado</p>
                <p className="text-lg font-bold">
                  {remaining === 0
                    ? "¡Cualquier momento!"
                    : remaining! <= 1
                      ? "Aprox. 1 minuto"
                      : `Aprox. ${remaining} minutos`}
                </p>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Aviso cuando esté listo */}
        {(order.status === "pending" || order.status === "preparing") && (
          alertOn ? (
            <p className="flex items-center justify-center gap-2 text-sm text-success">
              <BellRing className="h-4 w-4" /> Te avisaremos con un sonido cuando esté listo. Deja esta página abierta.
            </p>
          ) : (
            <Button variant="outline" className="w-full gap-2" onClick={enableAlert}>
              <Bell className="h-4 w-4" /> Avisarme cuando esté listo
            </Button>
          )
        )}

        {/* Progress Steps */}
        <div className="flex justify-between px-4">
          {(["pending", "preparing", "ready", "delivered"] as const).map((step, i) => {
            const steps = ["pending", "preparing", "ready", "delivered"];
            const currentIdx = steps.indexOf(order.status);
            const isActive = i <= currentIdx;
            return (
              <div key={step} className="flex flex-col items-center gap-1">
                <div
                  className={`h-3 w-3 rounded-full ${
                    isActive ? "bg-primary" : "bg-muted"
                  }`}
                />
                <span className={`text-xs ${isActive ? "text-primary font-medium" : "text-muted-foreground"}`}>
                  {step === "pending" && "Recibido"}
                  {step === "preparing" && "Preparando"}
                  {step === "ready" && "Listo"}
                  {step === "delivered" && "Entregado"}
                </span>
              </div>
            );
          })}
        </div>

        {/* Order Items */}
        <Card>
          <CardContent className="p-4 space-y-3">
            <h3 className="font-semibold">Tu pedido</h3>
            {order.order_items?.map((item) => (
              <div key={item.id} className="flex justify-between text-sm">
                <span>
                  <span className="font-medium text-primary">{item.quantity}x</span>{" "}
                  {item.product_name}
                </span>
                <span className="font-medium">${item.subtotal.toFixed(2)}</span>
              </div>
            ))}
            <div className="border-t pt-2 flex justify-between font-bold">
              <span>Total</span>
              <span className="text-primary">${Number(order.total).toFixed(2)}</span>
            </div>
          </CardContent>
        </Card>

        {/* Servicio en la mesa */}
        {order.status !== "cancelled" && (
          <TableService
            restaurantId={order.restaurant_id ?? null}
            table={table}
            tableToken={tableToken}
            locked={!!tableToken}
            orderId={order.id}
            onTableChange={(t) => {
              setTable(t);
              if (order.restaurant_id) saveMyCustomer(order.restaurant_id, { ...getMyCustomer(order.restaurant_id), table: t });
            }}
          />
        )}

        {/* Otra ronda: vuelve al menú del restaurante con la mesa puesta */}
        <Link
          href={slug
            ? `/r/${slug}/menu${tableToken ? `?t=${encodeURIComponent(tableToken)}` : table ? `?mesa=${encodeURIComponent(table)}` : ""}`
            : "/menu"}
          className="block"
        >
          <Button className="w-full gap-2 bg-primary hover:bg-primary/90">
            <Plus className="h-4 w-4" /> Pedir algo más
          </Button>
        </Link>
      </div>
    </main>
  );
}
