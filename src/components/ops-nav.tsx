"use client";

// Controles comunes de las pantallas operativas (POS, cocina, salón):
// volver al panel del restaurante, tema y salir, con nombre visible.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, LogOut } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";

export function OpsNav({ className, showTheme = true }: { className?: string; showTheme?: boolean }) {
  const pathname = usePathname() ?? "";
  const m = pathname.match(/^\/r\/([a-z0-9][a-z0-9-]*[a-z0-9])(?:\/|$)/);
  const base = m ? `/r/${m[1]}` : "";

  async function signOut() {
    await createClient().auth.signOut();
    window.location.href = "/login";
  }

  return (
    <div className={cn("flex items-center gap-1", className)}>
      <Link
        href={`${base}/admin/menu`}
        className="flex h-9 items-center gap-2 rounded-lg px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        title="Ir al panel"
      >
        <LayoutDashboard className="h-4 w-4" />
        <span className="hidden md:inline">Panel</span>
      </Link>
      {showTheme && <ThemeToggle />}
      <button
        onClick={signOut}
        className="flex h-9 items-center gap-2 rounded-lg px-2.5 text-sm text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
        title="Cerrar sesión"
      >
        <LogOut className="h-4 w-4" />
        <span className="hidden md:inline">Salir</span>
      </button>
    </div>
  );
}
