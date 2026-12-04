"use client";

// Controles comunes de las pantallas operativas (POS, cocina, salón):
// pantalla completa, volver al panel del restaurante, tema y salir.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { LayoutDashboard, LogOut, Maximize, Minimize } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { ThemeToggle } from "@/components/theme-toggle";
import { ServiceCallsBell } from "@/components/service-calls-bell";
import { PrintAlerts } from "@/components/print-alerts";
import { cn } from "@/lib/utils";

// ── Pantalla completa (API Fullscreen, con prefijo webkit para Safari/iPad) ──
type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };

function subscribeFs(cb: () => void) {
  document.addEventListener("fullscreenchange", cb);
  document.addEventListener("webkitfullscreenchange", cb);
  return () => {
    document.removeEventListener("fullscreenchange", cb);
    document.removeEventListener("webkitfullscreenchange", cb);
  };
}
const isFullscreen = () => !!(document.fullscreenElement || (document as FsDoc).webkitFullscreenElement);
const canFullscreen = () => {
  const el = document.documentElement as FsEl;
  const d = document as FsDoc & { webkitFullscreenEnabled?: boolean };
  const enabled = d.fullscreenEnabled ?? d.webkitFullscreenEnabled ?? true;
  return enabled && !!(el.requestFullscreen || el.webkitRequestFullscreen);
};

export function useFullscreen() {
  const active = useSyncExternalStore(subscribeFs, isFullscreen, () => false);
  const supported = useSyncExternalStore(subscribeFs, canFullscreen, () => false);
  async function toggle() {
    if (isFullscreen()) {
      const d = document as FsDoc;
      try { await (document.exitFullscreen ? document.exitFullscreen() : d.webkitExitFullscreen?.()); } catch { /* ya salió */ }
      return;
    }
    const el = document.documentElement as FsEl;
    const hint = () => toast.info("El navegador no permitió la pantalla completa. Pulsa F11 para activarla.");
    // Algunos navegadores o vistas incrustadas lo rechazan o dejan la petición sin respuesta
    const timer = window.setTimeout(() => { if (!isFullscreen()) hint(); }, 1500);
    try {
      await (el.requestFullscreen ? el.requestFullscreen({ navigationUI: "hide" }) : el.webkitRequestFullscreen?.());
      window.clearTimeout(timer);
    } catch {
      window.clearTimeout(timer);
      hint();
    }
  }
  return { active, supported, toggle };
}

export function OpsNav({ className, showTheme = true }: { className?: string; showTheme?: boolean }) {
  const pathname = usePathname() ?? "";
  const m = pathname.match(/^\/r\/([a-z0-9][a-z0-9-]*[a-z0-9])(?:\/|$)/);
  const base = m ? `/r/${m[1]}` : "";
  const fs = useFullscreen();

  async function signOut() {
    await createClient().auth.signOut();
    window.location.href = "/login";
  }

  return (
    <div className={cn("flex items-center gap-1", className)}>
      <PrintAlerts />
      <ServiceCallsBell />
      {fs.supported && (
        <button
          type="button"
          onClick={fs.toggle}
          aria-pressed={fs.active}
          className={cn(
            "flex h-9 items-center gap-2 rounded-lg px-2.5 text-sm transition-colors",
            fs.active ? "bg-primary/10 text-primary hover:bg-primary/15" : "text-muted-foreground hover:bg-muted hover:text-foreground"
          )}
          title={fs.active ? "Salir de pantalla completa (Esc)" : "Pantalla completa"}
        >
          {fs.active ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
          <span className="hidden whitespace-nowrap 2xl:inline">{fs.active ? "Ventana normal" : "Pantalla completa"}</span>
        </button>
      )}
      <Link
        href={`${base}/admin/menu`}
        className="flex h-9 items-center gap-2 rounded-lg px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        title="Ir al panel"
      >
        <LayoutDashboard className="h-4 w-4" />
        <span className="hidden xl:inline">Panel</span>
      </Link>
      {showTheme && <ThemeToggle />}
      <button
        onClick={signOut}
        className="flex h-9 items-center gap-2 rounded-lg px-2.5 text-sm text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
        title="Cerrar sesión"
      >
        <LogOut className="h-4 w-4" />
        <span className="hidden xl:inline">Salir</span>
      </button>
    </div>
  );
}
