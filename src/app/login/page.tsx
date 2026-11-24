"use client";

import { useState } from "react";
import Link from "next/link";
import { ChefHat, Eye, EyeOff, Loader2, LogIn, ReceiptText, ShoppingBag } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ThemeToggle } from "@/components/theme-toggle";

// Mensajes de error de autenticación en español
function friendlyError(msg: string): string {
  if (/invalid login credentials/i.test(msg)) return "Correo o contraseña incorrectos.";
  if (/demasiados intentos/i.test(msg)) return msg;
  if (/network|fetch/i.test(msg)) return "No hay conexión con el servidor. Revisa la red e inténtalo de nuevo.";
  return msg;
}

const FEATURES = [
  { icon: ShoppingBag, title: "Caja rápida", text: "Cobra en segundos, con o sin internet." },
  { icon: ChefHat, title: "Cocina en vivo", text: "Los pedidos llegan al instante a la pantalla." },
  { icon: ReceiptText, title: "Comprobantes NCF", text: "Facturación lista para la DGII." },
];

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const supabase = createClient();

    const { data: signIn, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error) {
      setError(friendlyError(error.message));
      setLoading(false);
      return;
    }

    // Redirigir según el rol del usuario:
    //   super_admin → panel global
    //   admin de un tenant → su admin
    //   cajero/cocina → POS / cocina
    let dest = "/pos";
    try {
      const uid = signIn.user?.id;
      if (uid) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("role, restaurant_id, restaurant:restaurants(slug)")
          .eq("id", uid)
          .single();
        const slug = (profile?.restaurant as unknown as { slug?: string } | null)?.slug;
        if (profile?.role === "super_admin") {
          dest = "/super-admin";
        } else if (slug) {
          if (profile?.role === "admin") dest = `/r/${slug}/admin/menu`;
          else if (profile?.role === "kitchen") dest = `/r/${slug}/kitchen`;
          else dest = `/r/${slug}/pos`;
        }
      }
    } catch {
      // Si algo falla, el default /pos sigue funcionando
    }
    window.location.href = dest;
  }

  return (
    <main className="relative grid min-h-screen flex-1 bg-background lg:grid-cols-[1.1fr_1fr]">
      {/* ── Panel de marca (escritorio) ── */}
      <section className="relative hidden overflow-hidden lg:flex lg:flex-col lg:justify-between p-12 text-white">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/demo-images/hamburguesa.jpg" alt="" className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-br from-[oklch(0.35_0.09_40/0.92)] via-[oklch(0.28_0.06_40/0.85)] to-[oklch(0.18_0.03_40/0.95)]" />

        <div className="relative flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/95 p-1.5 shadow-lg">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="" className="h-full w-full object-contain" />
          </span>
          <span className="font-display text-2xl font-semibold tracking-tight">AuraFood</span>
        </div>

        <div className="relative max-w-md space-y-8">
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[oklch(0.85_0.09_85)]">Sistema para restaurantes</p>
            <h2 className="font-display text-5xl font-medium leading-[1.05] tracking-tight">
              Tu restaurante, <em className="text-[oklch(0.85_0.09_85)]">en orden.</em>
            </h2>
          </div>
          <ul className="space-y-4">
            {FEATURES.map((f) => (
              <li key={f.title} className="flex items-start gap-3">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 ring-1 ring-white/15">
                  <f.icon className="h-[18px] w-[18px]" />
                </span>
                <span>
                  <span className="block font-medium">{f.title}</span>
                  <span className="block text-sm text-white/70">{f.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-xs text-white/50">© {new Date().getFullYear()} AuraFood</p>
      </section>

      {/* ── Formulario ── */}
      <section className="relative flex items-center justify-center px-6 py-12">
        <div className="absolute right-4 top-4">
          <ThemeToggle />
        </div>

        <div className="w-full max-w-sm animate-premium-in">
          <div className="mb-8 space-y-2">
            <span className="mb-6 flex h-14 w-14 items-center justify-center rounded-2xl border bg-card p-2 shadow-soft lg:hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo.png" alt="Logo" className="h-full w-full object-contain" />
            </span>
            <h1 className="font-display text-3xl font-medium tracking-tight">Bienvenido</h1>
            <p className="text-sm text-muted-foreground">Inicia sesión para abrir la caja, la cocina o el panel.</p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="email">Correo electrónico</Label>
              <Input
                id="email"
                type="email"
                autoComplete="username"
                autoFocus
                placeholder="tu@correo.com"
                value={email}
                onChange={(e) => { setEmail(e.target.value); setError(null); }}
                className="h-11"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="password">Contraseña</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPw ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setError(null); }}
                  className="h-11 pr-11"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPw((v) => !v)}
                  aria-label={showPw ? "Ocultar contraseña" : "Mostrar contraseña"}
                  className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-muted-foreground hover:text-foreground"
                >
                  {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {error && (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {error}
              </p>
            )}

            <Button type="submit" className="h-11 w-full text-base font-semibold" disabled={loading}>
              {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <LogIn className="mr-2 h-4 w-4" />}
              {loading ? "Ingresando…" : "Iniciar sesión"}
            </Button>
          </form>

          <p className="mt-8 text-center text-sm text-muted-foreground">
            ¿Tienes un restaurante nuevo?{" "}
            <Link href="/signup" className="font-medium text-primary hover:underline">
              Créalo gratis
            </Link>
          </p>
        </div>
      </section>
    </main>
  );
}
