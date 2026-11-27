"use client";

// Apertura de turno del cajero (fondo de caja inicial).
import { useState } from "react";
import { Loader2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import type { Shift } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { currentUser } from "./cash-data";

export function OpenShiftCard({ tenantId, cashier, onOpened }: { tenantId: string; cashier?: { id: string; name: string } | null; onOpened: (s: Shift) => void }) {
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);

  async function open() {
    const cash = parseFloat(amount);
    if (!Number.isFinite(cash) || cash < 0) { toast.error("Indica el efectivo inicial (puede ser 0)"); return; }
    setBusy(true);
    const supabase = createClient();
    // El turno es del cajero identificado por código (o del usuario de la sesión)
    const me = cashier ?? (await currentUser(supabase));
    if (!me) { setBusy(false); toast.error("Sesión no válida"); return; }
    const { data, error } = await supabase
      .from("shifts")
      .insert({ restaurant_id: tenantId, user_id: me.id, user_name: me.name, opening_cash: cash, status: "open" })
      .select("*")
      .single();
    setBusy(false);
    if (error || !data) { toast.error("No se pudo abrir el turno"); return; }
    toast.success(`Turno abierto con $${cash.toFixed(2)}`);
    onOpened(data as Shift);
  }

  return (
    <div className="w-full max-w-sm rounded-2xl border bg-card p-6 shadow-soft">
      <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <Wallet className="h-6 w-6" />
      </span>
      <h2 className="font-display text-2xl font-medium tracking-tight">Abrir turno de caja</h2>
      {cashier && <p className="mt-0.5 text-sm font-medium text-primary">{cashier.name}</p>}
      <p className="mt-1 text-sm text-muted-foreground">
        Cuenta el efectivo con el que empiezas (fondo de caja). Todas tus ventas quedarán en este turno hasta que hagas el corte.
      </p>
      <label className="mt-5 block text-sm font-medium">Efectivo inicial</label>
      <Input
        type="number"
        inputMode="decimal"
        min={0}
        step="0.01"
        autoFocus
        placeholder="0.00"
        className="mt-1 h-12 text-lg"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") open(); }}
      />
      <Button className="mt-4 h-11 w-full text-base" disabled={busy} onClick={open}>
        {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        Abrir turno
      </Button>
    </div>
  );
}
