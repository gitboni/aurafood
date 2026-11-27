"use client";

// Pantalla de identificación del cajero por código (PIN).
// En una caja compartida, cada persona entra con su código y el POS
// trabaja con SU turno. Si el restaurante aún no asignó códigos, se
// puede continuar con el usuario de la sesión.
import { useEffect, useState } from "react";
import { Delete, Loader2, LockKeyhole } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";

export type Cashier = { id: string; name: string };

export function CashierLock({
  tenantId, sessionUser, onUnlock,
}: {
  tenantId: string;
  sessionUser: Cashier | null;
  onUnlock: (c: Cashier) => void;
}) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pinsConfigured, setPinsConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    createClient()
      .rpc("staff_pin_status", { p_restaurant_id: tenantId })
      .then(({ data, error }) => setPinsConfigured(!error && Array.isArray(data) && data.length > 0));
  }, [tenantId]);

  async function verify(code: string) {
    setBusy(true);
    setError(null);
    const { data, error } = await createClient().rpc("verify_staff_pin", { p_restaurant_id: tenantId, p_pin: code });
    setBusy(false);
    const row = Array.isArray(data) ? data[0] : data;
    if (error || !row?.user_id) {
      setError(error?.message ?? "Código incorrecto");
      setPin("");
      return;
    }
    onUnlock({ id: row.user_id, name: row.display_name || "Cajero" });
  }

  function press(d: string) {
    if (busy) return;
    setError(null);
    setPin((p) => (p.length >= 6 ? p : p + d));
  }

  // Teclado físico
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") setPin((p) => p.slice(0, -1));
      else if (e.key === "Enter" && pin.length >= 4) verify(pin);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="w-full max-w-xs rounded-2xl border bg-card p-6 text-center shadow-soft">
      <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <LockKeyhole className="h-6 w-6" />
      </span>
      <h2 className="font-display text-2xl font-medium tracking-tight">¿Quién está en la caja?</h2>
      <p className="mt-1 text-sm text-muted-foreground">Escribe tu código de cajero</p>

      <div className="my-5 flex justify-center gap-2.5" aria-live="polite">
        {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
          <span key={i} className={`h-3.5 w-3.5 rounded-full ${i < pin.length ? "bg-primary" : "bg-muted"}`} />
        ))}
      </div>
      {error && <p className="-mt-2 mb-3 text-sm font-medium text-destructive">{error}</p>}

      <div className="grid grid-cols-3 gap-2">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button key={d} onClick={() => press(d)} className="h-14 rounded-xl border bg-background text-xl font-semibold transition-colors hover:bg-muted active:scale-95">{d}</button>
        ))}
        <button onClick={() => setPin((p) => p.slice(0, -1))} className="flex h-14 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted" aria-label="Borrar">
          <Delete className="h-5 w-5" />
        </button>
        <button onClick={() => press("0")} className="h-14 rounded-xl border bg-background text-xl font-semibold hover:bg-muted active:scale-95">0</button>
        <button onClick={() => pin.length >= 4 && verify(pin)} disabled={pin.length < 4 || busy}
          className="flex h-14 items-center justify-center rounded-xl bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-40">
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : "Entrar"}
        </button>
      </div>

      {pinsConfigured === false && sessionUser && (
        <div className="mt-5 border-t pt-4">
          <p className="mb-2 text-xs text-muted-foreground">Aún no hay códigos asignados (se asignan en Panel → Usuarios).</p>
          <Button variant="outline" className="w-full" onClick={() => onUnlock(sessionUser)}>Continuar como {sessionUser.name}</Button>
        </div>
      )}
    </div>
  );
}
