"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useTenantId } from "@/lib/tenant-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Lock, X } from "lucide-react";
import { toast } from "sonner";

export function ManagerPinDialog({
  action,
  onSuccess,
  onClose,
}: {
  action: string;
  onSuccess: () => void;
  onClose: () => void;
}) {
  const [pin, setPin] = useState("");
  const [checking, setChecking] = useState(false);
  const { tenantId } = useTenantId();

  // La comprobación se hace en el servidor: el PIN (cifrado) nunca llega al navegador
  async function verify() {
    if (!pin.trim() || !tenantId) return;
    setChecking(true);
    const { data, error } = await createClient().rpc("verify_manager_pin", { p_restaurant_id: tenantId, p_pin: pin.trim() });
    setChecking(false);
    if (error) {
      toast.error(error.message || "No se pudo verificar el PIN");
      setPin("");
      return;
    }
    const res = (Array.isArray(data) ? data[0] : data) as { configured: boolean; ok: boolean } | null;
    // Sin PIN configurado se permite, para no bloquear hasta que el admin lo asigne
    if (!res?.configured) {
      toast.warning("PIN no configurado — acción permitida");
      onSuccess();
      return;
    }
    if (res.ok) onSuccess();
    else {
      toast.error("PIN incorrecto");
      setPin("");
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-card rounded-xl max-w-xs w-full p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-primary">
            <Lock className="h-5 w-5" />
            <h3 className="font-bold text-lg">PIN del Gerente</h3>
          </div>
          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <p className="text-sm text-muted-foreground">
          Ingresa el PIN para autorizar: <strong>{action}</strong>
        </p>

        <Input
          type="password"
          inputMode="numeric"
          maxLength={6}
          autoFocus
          placeholder="••••"
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
          onKeyDown={(e) => { if (e.key === "Enter") verify(); }}
          className="text-center text-2xl tracking-[0.5em] font-bold"
        />

        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground"
            onClick={verify}
            disabled={checking || !pin.trim()}
          >
            {checking ? "Verificando..." : "Autorizar"}
          </Button>
        </div>
      </div>
    </div>
  );
}
