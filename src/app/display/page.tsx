"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Order } from "@/lib/types";
import { getSettings } from "@/lib/settings";
import { ChefHat, CheckCircle2, Clock } from "lucide-react";
import { useTenantId } from "@/lib/tenant-client";
import { mesaLabel } from "@/lib/table-label";

// Public display: pickup screen for customers. No login required.
export default function DisplayPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [restaurantName, setRestaurantName] = useState("Cocina");
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const supabase = createClient();
  const { tenantId } = useTenantId();

  async function load() {
    if (!tenantId) return;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const { data } = await supabase
      .from("orders")
      .select("id, order_number, status, customer_name, customer_table, created_at, updated_at")
      .eq("restaurant_id", tenantId)
      .in("status", ["preparing", "ready"])
      .gte("created_at", today.toISOString())
      .order("created_at", { ascending: true });
    setOrders((data as Order[]) ?? []);
  }

  useEffect(() => {
    if (!tenantId) return;
    getSettings(tenantId).then((s) => {
      setRestaurantName(s.restaurant_name);
      if (s.logo_url) setLogoUrl(s.logo_url);
    });
    load();
    const ch = supabase
      .channel(`display-orders-${tenantId}`)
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
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { supabase.removeChannel(ch); clearInterval(tick); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  const preparing = orders.filter((o) => o.status === "preparing");
  const ready = orders.filter((o) => o.status === "ready");

  function minsAgo(d: string) {
    const m = Math.floor((now - new Date(d).getTime()) / 60000);
    if (m < 1) return "ahora";
    if (m < 60) return `${m}m`;
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  }

  return (
    <div className="dark min-h-screen bg-gradient-to-br from-background via-background to-black text-foreground p-6 flex flex-col">
      {/* Header */}
      <header className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          {logoUrl ? (
            <img src={logoUrl} alt="" className="h-12 w-12 rounded-xl object-cover" />
          ) : (
            <div className="h-12 w-12 rounded-xl bg-primary flex items-center justify-center text-2xl">🍽️</div>
          )}
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight">{restaurantName}</h1>
            <p className="text-sm text-muted-foreground">Estado de pedidos en tiempo real</p>
          </div>
        </div>
        <div className="text-right">
          <div className="text-3xl font-bold tabular-nums">
            {new Date(now).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" })}
          </div>
          <p className="text-xs text-muted-foreground">{new Date(now).toLocaleDateString("es-MX", { weekday: "long", day: "2-digit", month: "long" })}</p>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-6 flex-1">
        {/* Preparing */}
        <section className="bg-info/40 border border-info/60 rounded-3xl p-6 overflow-hidden">
          <div className="flex items-center gap-3 mb-5">
            <ChefHat className="h-8 w-8 text-info" />
            <h2 className="text-3xl font-bold">Preparando</h2>
            <span className="ml-auto bg-info/20 text-info px-4 py-1 rounded-full text-2xl font-bold tabular-nums">
              {preparing.length}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-3">
            {preparing.map((o) => (
              <div key={o.id} className="bg-info/30 border border-info/60 rounded-2xl p-4 flex flex-col items-center">
                <span className="text-5xl font-extrabold tabular-nums">#{o.order_number}</span>
                {o.customer_table && (
                  <span className="mt-1 text-info font-medium">{mesaLabel(o.customer_table)}</span>
                )}
                <span className="mt-2 text-xs text-info flex items-center gap-1">
                  <Clock className="h-3 w-3" /> {minsAgo(o.created_at)}
                </span>
              </div>
            ))}
            {preparing.length === 0 && (
              <p className="col-span-3 text-center text-info py-8 italic">Sin pedidos en preparación</p>
            )}
          </div>
        </section>

        {/* Ready */}
        <section className="bg-success/40 border border-success/60 rounded-3xl p-6 overflow-hidden">
          <div className="flex items-center gap-3 mb-5">
            <CheckCircle2 className="h-8 w-8 text-success" />
            <h2 className="text-3xl font-bold">¡Listos para recoger!</h2>
            <span className="ml-auto bg-success/20 text-success px-4 py-1 rounded-full text-2xl font-bold tabular-nums">
              {ready.length}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-3">
            {ready.map((o) => (
              <div key={o.id}
                className="bg-success/40 border-2 border-success/60 rounded-2xl p-4 flex flex-col items-center animate-pulse">
                <span className="text-6xl font-extrabold tabular-nums text-success">#{o.order_number}</span>
                {o.customer_name && (
                  <span className="mt-1 text-success font-semibold truncate max-w-full">{o.customer_name}</span>
                )}
                {o.customer_table && (
                  <span className="mt-0.5 text-success text-sm">{mesaLabel(o.customer_table)}</span>
                )}
              </div>
            ))}
            {ready.length === 0 && (
              <p className="col-span-3 text-center text-success py-8 italic">Nada listo todavía</p>
            )}
          </div>
        </section>
      </div>

      <footer className="text-center text-xs text-muted-foreground mt-6">
        Sigue tu pedido escaneando el código QR de tu mesa
      </footer>
    </div>
  );
}
