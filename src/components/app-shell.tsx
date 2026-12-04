"use client";

// ============================================================
// Estructura común del panel (admin del restaurante y super-admin):
// menú lateral agrupado por áreas, usuario y sesión abajo, y en
// móvil una barra superior con el menú en un panel deslizable.
// Los enlaces conservan el restaurante (/r/<slug>/...) si lo hay.
// ============================================================

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BarChart3, CalendarCheck, Calculator, ChefHat, Factory, Clock, FileText, History, LayoutDashboard, LayoutGrid,
  LogOut, MapPin, Megaphone, Menu as MenuIcon, Monitor, Package, Package2, Printer, QrCode, Settings,
  ShieldCheck, ShoppingBag, UserCheck, Sliders, Store, Table2, TrendingUp, UserCircle, Users, type LucideIcon,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { ThemeToggle } from "@/components/theme-toggle";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

type Item = { href: string; label: string; icon: LucideIcon; external?: boolean };
type Group = { title: string; items: Item[] };

const ADMIN_NAV: Group[] = [
  {
    title: "Operación",
    items: [
      { href: "/pos", label: "Punto de venta", icon: ShoppingBag, external: true },
      { href: "/kitchen", label: "Cocina", icon: ChefHat, external: true },
      { href: "/floor", label: "Salón", icon: LayoutGrid, external: true },
      { href: "/display", label: "Pantalla pública", icon: Monitor, external: true },
      { href: "/menu", label: "Menú QR (cliente)", icon: QrCode, external: true },
    ],
  },
  {
    title: "Menú",
    items: [
      { href: "/admin/menu", label: "Productos", icon: LayoutDashboard },
      { href: "/admin/combos", label: "Combos", icon: Package2 },
      { href: "/admin/modifiers", label: "Modificadores", icon: Sliders },
    ],
  },
  {
    title: "Ventas",
    items: [
      { href: "/admin/reports", label: "Reportes", icon: BarChart3 },
      { href: "/admin/profitability", label: "Rentabilidad", icon: Calculator },
      { href: "/admin/shifts", label: "Corte de caja", icon: Clock },
      { href: "/admin/day-close", label: "Cierre del día", icon: CalendarCheck },
      { href: "/admin/cashier-report", label: "Reporte de cajeros", icon: UserCheck },
      { href: "/admin/customers", label: "Clientes", icon: UserCircle },
    ],
  },
  {
    title: "Inventario",
    items: [
      { href: "/admin/inventory", label: "Stock e insumos", icon: Package },
      { href: "/admin/production", label: "Producción", icon: Factory },
    ],
  },
  {
    title: "Configuración",
    items: [
      { href: "/admin/tables", label: "Mesas", icon: Table2 },
      { href: "/admin/locations", label: "Sucursales", icon: MapPin },
      { href: "/admin/users", label: "Usuarios", icon: Users },
      { href: "/admin/ncf", label: "Comprobantes NCF", icon: FileText },
      { href: "/admin/printers", label: "Impresoras", icon: Printer },
      { href: "/admin/settings", label: "Ajustes", icon: Settings },
      { href: "/admin/audit", label: "Auditoría", icon: History },
    ],
  },
];

const SUPER_NAV: Group[] = [
  {
    title: "Plataforma",
    items: [
      { href: "/super-admin", label: "Resumen", icon: LayoutDashboard },
      { href: "/super-admin/restaurants", label: "Restaurantes", icon: Store },
      { href: "/super-admin/insights", label: "Insights", icon: TrendingUp },
      { href: "/super-admin/users", label: "Usuarios", icon: Users },
      { href: "/super-admin/announcements", label: "Anuncios", icon: Megaphone },
      { href: "/super-admin/audit", label: "Auditoría global", icon: History },
    ],
  },
];

const ROLE_LABEL: Record<string, string> = {
  super_admin: "Super admin",
  admin: "Administrador",
  cashier: "Caja",
  kitchen: "Cocina",
};

function tenantBase(pathname: string): string {
  const m = pathname.match(/^\/r\/([a-z0-9][a-z0-9-]*[a-z0-9])(?:\/|$)/);
  return m ? `/r/${m[1]}` : "";
}

function useCurrentUser() {
  const [user, setUser] = useState<{ name: string; role: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const { data: { user: u } } = await supabase.auth.getUser();
      if (!u || cancelled) return;
      const { data: p } = await supabase.from("profiles").select("display_name, role").eq("id", u.id).maybeSingle();
      if (!cancelled) setUser({ name: p?.display_name || u.email || "Usuario", role: p?.role ?? "" });
    })();
    return () => { cancelled = true; };
  }, []);
  return user;
}

function NavList({ groups, base, pathname, onNavigate }: { groups: Group[]; base: string; pathname: string; onNavigate?: () => void }) {
  return (
    <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
      {groups.map((g) => (
        <div key={g.title}>
          <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground/80">
            {g.title}
          </p>
          <ul className="space-y-0.5">
            {g.items.map((it) => {
              const href = it.href.startsWith("/super-admin") ? it.href : `${base}${it.href}`;
              const active = it.href === "/super-admin"
                ? pathname === href
                : pathname === href || pathname.startsWith(`${href}/`);
              const Icon = it.icon;
              return (
                <li key={it.href}>
                  <Link
                    href={href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "group flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
                      active
                        ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                        : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
                    )}
                  >
                    <Icon className={cn("h-4 w-4 shrink-0", active ? "text-primary" : "text-muted-foreground group-hover:text-primary")} />
                    <span className="truncate">{it.label}</span>
                    {it.external && <span className="ml-auto text-[11px] text-muted-foreground/70 opacity-0 group-hover:opacity-100">abrir</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function AppShell({ variant, children }: { variant: "admin" | "super"; children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const base = tenantBase(pathname);
  const groups = variant === "super" ? SUPER_NAV : ADMIN_NAV;
  const user = useCurrentUser();
  const [open, setOpen] = useState(false);

  async function signOut() {
    await createClient().auth.signOut();
    window.location.href = "/login";
  }

  const brand = (
    <Link href={variant === "super" ? "/super-admin" : `${base}/admin/menu`} className="flex items-center gap-2.5 px-5 h-16 shrink-0 border-b border-sidebar-border">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-soft">
        {variant === "super" ? <ShieldCheck className="h-4 w-4" /> : <ChefHat className="h-4 w-4" />}
      </span>
      <span className="leading-tight">
        <span className="block font-display text-lg font-semibold tracking-tight">AuraFood</span>
        <span className="block text-[11px] text-muted-foreground">{variant === "super" ? "Super admin" : "Panel del restaurante"}</span>
      </span>
    </Link>
  );

  const footer = (
    <div className="shrink-0 border-t border-sidebar-border p-3">
      <div className="flex items-center gap-3 rounded-lg px-2 py-2">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-semibold text-secondary-foreground">
          {(user?.name ?? "·").slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-sm font-medium">{user?.name ?? "…"}</span>
          <span className="block truncate text-xs text-muted-foreground">{ROLE_LABEL[user?.role ?? ""] ?? ""}</span>
        </span>
        <ThemeToggle />
      </div>
      <button
        onClick={signOut}
        className="mt-1 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
      >
        <LogOut className="h-4 w-4" /> Cerrar sesión
      </button>
    </div>
  );

  return (
    <div className="min-h-screen bg-background lg:pl-64">
      {/* Menú lateral (escritorio) */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-sidebar-border bg-sidebar lg:flex">
        {brand}
        <NavList groups={groups} base={base} pathname={pathname} />
        {footer}
      </aside>

      {/* Barra superior (móvil / tablet) */}
      <div className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-background/90 px-4 backdrop-blur lg:hidden">
        <button
          onClick={() => setOpen(true)}
          aria-label="Abrir menú"
          className="flex h-9 w-9 items-center justify-center rounded-lg border bg-card"
        >
          <MenuIcon className="h-4 w-4" />
        </button>
        <span className="font-display text-lg font-semibold">AuraFood</span>
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="w-72 p-0 bg-sidebar flex flex-col gap-0">
          <SheetTitle className="sr-only">Menú</SheetTitle>
          {brand}
          <NavList groups={groups} base={base} pathname={pathname} onNavigate={() => setOpen(false)} />
          {footer}
        </SheetContent>
      </Sheet>

      <div className="min-w-0">{children}</div>
    </div>
  );
}
