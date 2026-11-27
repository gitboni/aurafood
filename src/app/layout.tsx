import type { Metadata } from "next";
import { createAdminClient } from "@/lib/supabase/admin";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  let name = "El Buen Comer";
  let favicon: string | null = null;

  try {
    const supabase = createAdminClient();
    const { data } = await supabase
      .from("settings")
      .select("restaurant_name, favicon_url")
      .eq("id", 1)
      .maybeSingle();
    if (data?.restaurant_name) name = data.restaurant_name;
    if (data?.favicon_url) favicon = data.favicon_url;
  } catch {
    // fall back to defaults
  }

  return {
    title: `${name} | Sistema POS`,
    description: `${name} — Sistema de punto de venta y menú digital.`,
    keywords: ["POS", "restaurante", "menú digital", name, "punto de venta"],
    openGraph: {
      title: name,
      description: `${name} — Menú digital`,
      type: "website",
      locale: "es_ES",
      siteName: name,
    },
    manifest: "/manifest.json",
    icons: favicon ? { icon: favicon, shortcut: favicon, apple: favicon } : undefined,
  };
}

// El service worker guarda en caché /_next/static (cache-first). En producción
// esos archivos cambian de nombre en cada build, pero en `next dev` no: el
// navegador seguiría usando código viejo. Por eso en desarrollo no se registra
// y además se elimina cualquiera instalado antes, junto con su caché.
function RegisterSW() {
  const script =
    process.env.NODE_ENV === "production"
      ? `if('serviceWorker' in navigator){navigator.serviceWorker.register('/sw.js').catch(function(){})}`
      : `if('serviceWorker' in navigator){navigator.serviceWorker.getRegistrations().then(function(rs){var had=rs.length>0;rs.forEach(function(r){r.unregister()});if(window.caches){caches.keys().then(function(ks){ks.forEach(function(k){caches.delete(k)})})}if(had&&!sessionStorage.getItem('aurafood-sw-cleared')){sessionStorage.setItem('aurafood-sw-cleared','1');location.reload()}}).catch(function(){})}`;
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}

// Aplica el tema guardado antes de pintar (evita el destello claro→oscuro
// y que unas páginas salgan oscuras y otras no).
function ThemeScript() {
  return (
    <script
      dangerouslySetInnerHTML={{
        __html: `try{if(localStorage.getItem('aurafood-theme')==='dark')document.documentElement.classList.add('dark')}catch(e){}`,
      }}
    />
  );
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" suppressHydrationWarning className="h-full antialiased">
      <head>
        <ThemeScript />
      </head>
      <body className="min-h-full flex flex-col">
        {children}
        <Toaster position="top-right" richColors />
        <RegisterSW />
      </body>
    </html>
  );
}
