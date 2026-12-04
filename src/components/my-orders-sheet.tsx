"use client";

// Panel "Mis pedidos" del menú QR: pedidos recientes de este teléfono,
// con su estado actual, enlace al seguimiento y botón para repetirlos.
import { useEffect, useState } from "react";
import Link from "next/link";
import { RotateCcw, ChevronRight } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { getMyOrders, isToday, type MyOrder } from "@/lib/my-orders";
import { mesaLabel } from "@/lib/table-label";

const STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: "Recibido", cls: "bg-warning/15 text-warning-foreground dark:text-warning" },
  preparing: { label: "Preparando", cls: "bg-info/15 text-info" },
  ready: { label: "¡Listo!", cls: "bg-success/15 text-success" },
  delivered: { label: "Entregado", cls: "bg-muted text-muted-foreground" },
  cancelled: { label: "Cancelado", cls: "bg-destructive/10 text-destructive" },
};

export function MyOrdersSheet({
  restaurantId,
  open,
  onOpenChange,
  onRepeat,
  canOrder,
}: {
  restaurantId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onRepeat: (o: MyOrder) => void;
  canOrder: boolean;
}) {
  const [orders, setOrders] = useState<MyOrder[]>([]);
  const [status, setStatus] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    const list = getMyOrders(restaurantId);
    setOrders(list);
    if (!list.length) return;
    createClient()
      .from("orders")
      .select("id, status")
      .in("id", list.map((o) => o.id))
      .then(({ data }) => {
        setStatus(Object.fromEntries((data ?? []).map((r) => [r.id as string, r.status as string])));
      });
  }, [open, restaurantId]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[85vh] overflow-y-auto rounded-t-2xl">
        <SheetHeader>
          <SheetTitle>Mis pedidos</SheetTitle>
        </SheetHeader>
        <div className="space-y-2 px-4 pb-6">
          {orders.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">Aún no has hecho pedidos desde este teléfono.</p>
          )}
          {orders.map((o) => {
            const st = STATUS[status[o.id]] ?? null;
            const when = new Date(o.created_at);
            return (
              <div key={o.id} className="rounded-xl border bg-card p-3">
                <div className="flex items-center gap-2">
                  <span className="font-semibold">#{o.order_number}</span>
                  <span className="text-xs text-muted-foreground">
                    {isToday(o.created_at)
                      ? when.toLocaleTimeString("es-DO", { hour: "2-digit", minute: "2-digit" })
                      : when.toLocaleDateString("es-DO", { weekday: "short", day: "2-digit", month: "short" })}
                    {o.table ? ` · ${mesaLabel(o.table)}` : ""}
                  </span>
                  {st && <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>{st.label}</span>}
                </div>
                <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                  {o.lines.map((l) => `${l.quantity}× ${l.name}`).join(", ")}
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-sm font-semibold tabular-nums text-primary">${Number(o.total).toFixed(2)}</span>
                  <div className="ml-auto flex gap-2">
                    {canOrder && (
                      <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => onRepeat(o)}>
                        <RotateCcw className="h-3.5 w-3.5" /> Repetir
                      </Button>
                    )}
                    <Link href={`/menu/order/${o.id}`}>
                      <Button size="sm" variant="ghost" className="h-8 gap-1">
                        Ver <ChevronRight className="h-3.5 w-3.5" />
                      </Button>
                    </Link>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </SheetContent>
    </Sheet>
  );
}
