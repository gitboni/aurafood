"use client";

// Botones del cliente en la mesa: "Llamar al mesero" y "Pedir la cuenta".
// Si aún no se sabe la mesa, la pregunta antes de avisar.
import { useState } from "react";
import { BellRing, ReceiptText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type Kind = "waiter" | "bill";

const DONE: Record<Kind, string> = {
  waiter: "Listo: el mesero viene a tu mesa",
  bill: "Listo: te llevan la cuenta a la mesa",
};

export function TableService({
  restaurantId,
  table,
  tableToken,
  locked = false,
  onTableChange,
  orderId,
  className,
}: {
  restaurantId: string | null;
  table: string;
  /** Código del QR de la mesa: el servidor confirma la mesa con él */
  tableToken?: string | null;
  /** La mesa no se puede escribir a mano (viene del QR o el restaurante lo exige) */
  locked?: boolean;
  onTableChange?: (t: string) => void;
  orderId?: string | null;
  className?: string;
}) {
  const [sending, setSending] = useState<Kind | null>(null);
  const [ask, setAsk] = useState<Kind | null>(null);
  const [draft, setDraft] = useState("");

  async function send(kind: Kind, tableLabel: string) {
    if (!restaurantId) return;
    setSending(kind);
    try {
      const res = await fetch("/api/menu/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurant_id: restaurantId, table: tableLabel, table_token: tableToken ?? null, kind, order_id: orderId ?? null }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; already?: boolean };
      if (res.status === 429) toast.info(data.error ?? "Ya avisamos al personal");
      else if (!res.ok) toast.error(data.error ?? "No se pudo avisar. Intenta de nuevo.");
      else toast.success(data.already ? "Ya habíamos avisado: enseguida te atienden" : DONE[kind]);
    } catch {
      toast.error("Sin conexión. Intenta de nuevo.");
    } finally {
      setSending(null);
    }
  }

  function request(kind: Kind) {
    if (locked && !tableToken && !table.trim()) {
      toast.info("Escanea el código QR de tu mesa para llamar al personal");
      return;
    }
    if (!table.trim() && !tableToken) {
      setDraft("");
      setAsk(kind);
      return;
    }
    send(kind, table.trim());
  }

  function confirmTable() {
    const t = draft.trim();
    if (!t || !ask) return;
    onTableChange?.(t);
    const kind = ask;
    setAsk(null);
    send(kind, t);
  }

  return (
    <>
      <div className={cn("grid grid-cols-2 gap-2", className)}>
        <Button type="button" variant="outline" className="gap-2" disabled={!!sending || !restaurantId} onClick={() => request("waiter")}>
          {sending === "waiter" ? <Loader2 className="h-4 w-4 animate-spin" /> : <BellRing className="h-4 w-4" />}
          Llamar mesero
        </Button>
        <Button type="button" variant="outline" className="gap-2" disabled={!!sending || !restaurantId} onClick={() => request("bill")}>
          {sending === "bill" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ReceiptText className="h-4 w-4" />}
          Pedir la cuenta
        </Button>
      </div>

      <Dialog open={!!ask} onOpenChange={(o) => { if (!o) setAsk(null); }}>
        <DialogContent className="max-w-xs">
          <DialogTitle>¿En qué mesa estás?</DialogTitle>
          <div className="space-y-2">
            <Label htmlFor="ts-table">Número o nombre de la mesa</Label>
            <Input
              id="ts-table"
              autoFocus
              maxLength={20}
              placeholder="Ej.: 5 o Terraza 2"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") confirmTable(); }}
            />
          </div>
          <Button onClick={confirmTable} disabled={!draft.trim()}>
            {ask === "bill" ? "Pedir la cuenta" : "Llamar al mesero"}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
