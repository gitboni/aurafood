"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Category, Product, ModifierGroup, SelectedModifier } from "@/lib/types";
import { comboAsProduct, type ComboFull } from "@/lib/combos";
import { getMyCustomer, getMyOrders, saveMyCustomer, saveMyOrder, type MyOrder } from "@/lib/my-orders";
import { MyOrdersSheet } from "@/components/my-orders-sheet";
import { TableService } from "@/components/table-service";
import { mesaLabel } from "@/lib/table-label";
import {
  Search,
  ShoppingCart,
  Plus,
  Minus,
  Trash2,
  Loader2,
  AlertCircle,
  CreditCard,
  X,
  Check,
  ZoomIn,
  Star,
  ClipboardList,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Dialog, DialogContent, DialogTrigger, DialogTitle } from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from "@/components/ui/sheet";
import { ThemeToggle } from "@/components/theme-toggle";
import { ModifierPicker } from "@/components/modifier-picker";
import { useCartStore, lineKeyOf, lineUnitPrice } from "@/lib/store";
import { toast } from "sonner";
import { TAG_BY_VALUE } from "@/lib/product-tags";

const RESTAURANT_NAME = process.env.NEXT_PUBLIC_RESTAURANT_NAME ?? "El Buen Comer";
const ENABLE_PAYMENTS = process.env.NEXT_PUBLIC_ENABLE_PAYMENTS === "true";

type Lang = "es" | "en";
// Nombre/descripción según idioma (cae a ES si no hay traducción)
const pName = (p: Product, lang: Lang) =>
  lang === "en" && p.name_en ? p.name_en : p.name;
const pDesc = (p: Product, lang: Lang) =>
  lang === "en" && p.description_en ? p.description_en : p.description;

export default function MenuPage() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerTable, setCustomerTable] = useState(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("mesa") ?? "";
  });
  const [notes, setNotes] = useState("");
  const [placing, setPlacing] = useState(false);
  const [tipPct, setTipPct] = useState(0);
  const [modGroups, setModGroups] = useState<Record<string, ModifierGroup[]>>({});
  const [pickerProduct, setPickerProduct] = useState<Product | null>(null);
  const [restaurantName, setRestaurantName] = useState(RESTAURANT_NAME);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [qrOrdering, setQrOrdering] = useState(true);
  const [qrTip, setQrTip] = useState(false);
  const [onlinePayment, setOnlinePayment] = useState(ENABLE_PAYMENTS);
  // ── Multi-tenant: resolver el restaurant_id antes de cargar nada
  const [tenantId, setTenantId] = useState<string | null>(null);
  // Idioma del menú (ES por defecto, EN si el restaurante tradujo)
  const [lang, setLang] = useState<"es" | "en">("es");
  // Combos visibles al cliente
  const [combos, setCombos] = useState<ComboFull[]>([]);
  const [myOrdersOpen, setMyOrdersOpen] = useState(false);
  const [myOrdersCount, setMyOrdersCount] = useState(0);
  // Mesa por código de QR: si hay código válido, la mesa no se puede cambiar
  const [tableToken, setTableToken] = useState<string | null>(null);
  const [tableRequired, setTableRequired] = useState(false);

  const { items, addItem, removeItem, updateQuantity, clearCart, total, count } =
    useCartStore();
  const supabase = createClient();
  const router = useRouter();

  useEffect(() => {
    // Resolver el slug del tenant: si estamos en /r/[slug]/menu, sacarlo
    // del path; si no, default a 'el-buen-comer' (compat con URLs viejas
    // mientras F3.2 no termina de mover todo).
    const path = typeof window !== "undefined" ? window.location.pathname : "";
    const m = path.match(/^\/r\/([a-z0-9][a-z0-9-]*[a-z0-9])(?:\/|$)/);
    const slug = m ? m[1] : "el-buen-comer";

    async function bootstrap() {
      // 1. Resolver slug → id
      const { data: tenant, error: tErr } = await supabase
        .from("restaurants")
        .select("id")
        .eq("slug", slug)
        .maybeSingle();
      if (tErr || !tenant) {
        console.error("Tenant resolve error", { slug, error: tErr });
        setError(true);
        setLoading(false);
        return;
      }
      const tid = tenant.id;
      setTenantId(tid);

      // Datos guardados en este teléfono: nombre, teléfono y mesa de la ronda anterior
      const saved = getMyCustomer(tid);
      setCustomerName((v) => v || saved.name);
      setCustomerPhone((v) => v || saved.phone);
      setMyOrdersCount(getMyOrders(tid).length);

      // Mesa por el código del QR (?t=...). Si no viene en el enlace, vale el
      // de la ronda anterior durante 3 horas (el cliente sigue en su mesa).
      const urlToken = new URLSearchParams(window.location.search).get("t");
      const recentToken = saved.token && saved.token_at && Date.now() - saved.token_at < 3 * 3600_000 ? saved.token : null;
      const token = urlToken || recentToken;
      try {
        const res = await fetch(`/api/menu/table?r=${encodeURIComponent(tid)}${token ? `&t=${encodeURIComponent(token)}` : ""}`);
        const info = (await res.json()) as { table: string | null; required?: boolean; invalid?: boolean };
        setTableRequired(!!info.required);
        if (info.table && token) {
          setTableToken(token);
          setCustomerTable(info.table);
          saveMyCustomer(tid, { ...saved, table: info.table, token, token_at: Date.now() });
        } else {
          if (info.invalid && urlToken) toast.error("Este QR de mesa ya no es válido. Pide ayuda al personal.");
          if (!info.required) setCustomerTable((v) => v || saved.table);
        }
      } catch {
        setCustomerTable((v) => v || saved.table);
      }

      // 2. Cargar categorías + productos + combos filtrados por tenant
      try {
        await loadCatalog(tid);
      } catch {
        setError(true);
      } finally {
        setLoading(false);
      }

      // 3. Modifiers + settings — paralelo, no bloquea el render
      loadModifiers(tid);
      supabase
        .from("settings")
        .select("*")
        .eq("restaurant_id", tid)
        .maybeSingle()
        .then(({ data }) => {
          if (!data) return;
          if (data.restaurant_name) setRestaurantName(data.restaurant_name);
          if (data.logo_url) setLogoUrl(data.logo_url);
          setQrOrdering(data.enable_qr_ordering ?? true);
          setQrTip(data.enable_qr_tip ?? false);
          setOnlinePayment(data.enable_online_payment ?? ENABLE_PAYMENTS);
        });
    }
    bootstrap();
  }, []);

  // Catálogo del restaurante. Devuelve los ids vendibles para depurar el carrito.
  async function loadCatalog(tid: string): Promise<Set<string>> {
    const [catRes, prodRes, comboRes] = await Promise.all([
      supabase.from("categories").select("*").eq("restaurant_id", tid).eq("active", true).order("sort_order"),
      supabase.from("products").select("*").eq("restaurant_id", tid).eq("available", true).order("sort_order"),
      supabase.from("combos").select("*, combo_items(*)").eq("restaurant_id", tid).eq("available", true).order("sort_order"),
    ]);
    if (catRes.error) throw catRes.error;
    if (prodRes.error) throw prodRes.error;
    if (catRes.data) setCategories(catRes.data);
    if (prodRes.data) setProducts(prodRes.data);
    // combos: la tabla puede no existir en setups viejos → ignorar error
    if (comboRes.data) setCombos(comboRes.data as ComboFull[]);
    return new Set([
      ...(prodRes.data ?? []).map((p) => p.id as string),
      ...((comboRes.data ?? []) as ComboFull[]).map((c) => c.id),
    ]);
  }

  // Agotados en vivo: si caja o cocina cambian el catálogo, el menú se
  // actualiza solo y saca del carrito lo que ya no se puede pedir.
  useEffect(() => {
    if (!tenantId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          const sellable = await loadCatalog(tenantId);
          loadModifiers(tenantId);
          const cart = useCartStore.getState();
          const gone = cart.items.filter((i) => !sellable.has(i.product.id));
          for (const g of gone) cart.removeItem(lineKeyOf(g.product.id, g.modifiers));
          if (gone.length) {
            const names = [...new Set(gone.map((g) => g.product.name))].join(", ");
            toast.warning(`Se agotó: ${names}. Lo quitamos de tu carrito.`, { duration: 7000 });
          }
        } catch { /* se reintenta en el próximo cambio */ }
      }, 400);
    };
    const filter = `restaurant_id=eq.${tenantId}`;
    const channel = supabase
      .channel(`menu-catalog-${tenantId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "products", filter }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "combos", filter }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "modifiers", filter }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "categories", filter }, refresh)
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  // Repetir un pedido anterior con los precios y la disponibilidad de hoy
  function repeatOrder(o: MyOrder) {
    const byId = new Map<string, Product>([
      ...products.map((p) => [p.id, p] as const),
      ...combos.map((c) => [c.id, comboAsProduct(c)] as const),
    ]);
    const missing: string[] = [];
    let added = 0;
    for (const l of o.lines) {
      const p = byId.get(l.id);
      if (!p) { missing.push(l.name); continue; }
      const allowed = new Map(
        (modGroups[p.id] ?? []).flatMap((g) => (g.modifiers ?? []).filter((m) => m.available !== false).map((m) => [m.id, m] as const))
      );
      if (l.modifiers.some((m) => !allowed.has(m.modifier_id))) { missing.push(l.name); continue; }
      const mods = l.modifiers.map((m) => ({ ...m, price: Number(allowed.get(m.modifier_id)!.price) || 0 }));
      const cart = useCartStore.getState();
      cart.addItem(p, mods);
      const key = lineKeyOf(p.id, mods);
      const line = useCartStore.getState().items.find((i) => lineKeyOf(i.product.id, i.modifiers) === key);
      if (line) {
        cart.updateQuantity(key, line.quantity - 1 + l.quantity);
        if (l.notes) cart.updateNotes(key, l.notes);
      }
      added += l.quantity;
    }
    setMyOrdersOpen(false);
    if (missing.length) toast.warning(`No disponible ahora: ${missing.join(", ")}`, { duration: 7000 });
    if (added) {
      toast.success("Agregado al carrito con los precios de hoy");
      setCartOpen(true);
    }
  }

  async function loadModifiers(tid: string) {
    const { data, error } = await supabase
      .from("product_modifier_groups")
      .select("product_id, modifier_groups(*, modifiers(*))")
      .eq("restaurant_id", tid);
    if (error || !data) return;
    const map: Record<string, ModifierGroup[]> = {};
    for (const row of data as unknown as { product_id: string; modifier_groups: ModifierGroup | null }[]) {
      const g = row.modifier_groups;
      if (!g) continue;
      if (g.modifiers) g.modifiers.sort((a, b) => a.sort_order - b.sort_order);
      (map[row.product_id] ??= []).push(g);
    }
    for (const pid of Object.keys(map)) map[pid].sort((a, b) => a.sort_order - b.sort_order);
    setModGroups(map);
  }

  function handleAdd(p: Product) {
    if (modGroups[p.id]?.length) setPickerProduct(p);
    else addItem(p);
  }

  const cartCount = count();
  const cartSubtotal = total();
  const tipValue = +(cartSubtotal * (tipPct / 100)).toFixed(2);
  const cartTotal = +(cartSubtotal + tipValue).toFixed(2);
  const featured = products.filter((p) => p.featured);
  // ids de combo para distinguirlos de productos en placeOrder
  const comboIds = new Set(combos.map((c) => c.id));

  // When searching: flat results. Otherwise: grouped by category.
  const searchResults = search
    ? products.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()))
    : null;

  const productsByCategory = categories
    .map((cat) => ({
      cat,
      items: products.filter((p) => p.category_id === cat.id),
    }))
    .filter(({ items }) => items.length > 0);

  function scrollToSection(catId: string) {
    document.getElementById(`section-${catId}`)?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
    setActiveSection(catId);
  }

  async function placeOrder(payOnline: boolean) {
    if (items.length === 0) return;
    if (!tenantId) {
      toast.error("No se pudo identificar el restaurante. Recarga la página.");
      return;
    }
    setPlacing(true);
    try {
      // El servidor calcula precios, modificadores y propina con los datos de la base;
      // aquí solo se envía qué se pidió.
      const res = await fetch("/api/orders/qr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          restaurant_id: tenantId,
          customer_name: customerName || null,
          customer_phone: customerPhone || null,
          customer_table: customerTable || null,
          table_token: tableToken,
          notes: notes || null,
          tip_pct: tipPct,
          items: items.map((i) => ({
            id: i.product.id,
            kind: comboIds.has(i.product.id) ? "combo" : "product",
            quantity: i.quantity,
            modifier_ids: (i.modifiers ?? []).map((m) => m.modifier_id),
            notes: i.notes || null,
          })),
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        order?: { id: string; order_number: number; total: number };
        error?: string;
      };
      const order = payload.order;
      if (!res.ok || !order) throw new Error(payload.error ?? "Error del servidor");
      if (Math.abs(Number(order.total) - cartTotal) > 0.009) {
        toast.info(`Total actualizado con los precios del menú: $${Number(order.total).toFixed(2)}`);
      }
      // Este teléfono recuerda el pedido (para verlo y repetirlo) y los datos
      // del cliente, para no escribirlos otra vez en la siguiente ronda.
      saveMyOrder(tenantId, {
        id: order.id,
        order_number: order.order_number,
        total: Number(order.total),
        created_at: new Date().toISOString(),
        table: customerTable || null,
        lines: items.map((i) => ({
          id: i.product.id,
          kind: comboIds.has(i.product.id) ? "combo" : "product",
          name: i.product.name,
          quantity: i.quantity,
          modifiers: i.modifiers ?? [],
          notes: i.notes ?? "",
        })),
      });
      saveMyCustomer(tenantId, { name: customerName, phone: customerPhone, table: customerTable, token: tableToken ?? undefined, token_at: tableToken ? Date.now() : undefined });
      setMyOrdersCount(getMyOrders(tenantId).length);
      clearCart();
      setCartOpen(false);
      setNotes("");
      setTipPct(0);

      // Deduct inventory stock (fire-and-forget)
      fetch("/api/inventory/consume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: order.id }),
      }).catch(() => {});

      if (payOnline) {
        // El servidor lee las líneas y precios de la orden guardada
        const res = await fetch("/api/payments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId: order.id }),
        });
        const data = await res.json();
        if (data.init_point) {
          window.location.href = data.init_point;
          return;
        }
        toast.error("No se pudo iniciar el pago online");
      }

      router.push(`/menu/order/${order.id}`);
    } catch (err) {
      console.error("placeOrder error:", err);
      const msg = err instanceof Error ? err.message : "Error desconocido";
      toast.error(`No se pudo crear el pedido: ${msg}`);
    } finally {
      setPlacing(false);
    }
  }

  if (loading) {
    return (
      <main className="flex-1 flex flex-col bg-gradient-to-br from-primary/5 to-gold/5 min-h-screen">
        {/* Header skeleton */}
        <div className="sticky top-0 z-40 bg-background/80 backdrop-blur-xl border-b border-border">
          <div className="max-w-lg mx-auto px-4 py-3 flex items-center justify-between">
            <div className="h-7 w-40 rounded-lg bg-muted animate-pulse" />
            <div className="h-8 w-8 rounded-lg bg-muted animate-pulse" />
          </div>
          <div className="max-w-lg mx-auto px-4 pb-3">
            <div className="h-9 w-full rounded-md bg-muted animate-pulse" />
          </div>
        </div>
        {/* Product grid skeleton */}
        <div className="max-w-lg mx-auto w-full px-4 pt-5">
          <div className="h-6 w-32 rounded bg-muted animate-pulse mb-4" />
          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="rounded-xl border border-border overflow-hidden bg-card">
                <div className="aspect-[4/3] bg-muted animate-pulse" />
                <div className="p-3 space-y-2">
                  <div className="h-4 w-3/4 rounded bg-muted animate-pulse" />
                  <div className="h-3 w-1/2 rounded bg-muted animate-pulse" />
                  <div className="flex items-center justify-between pt-1">
                    <div className="h-5 w-12 rounded bg-muted animate-pulse" />
                    <div className="h-7 w-16 rounded-md bg-muted animate-pulse" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </main>
    );
  }

  if (error) {
    return (
      <main className="flex-1 flex flex-col items-center justify-center min-h-screen bg-gradient-to-br from-primary/5 to-gold/5 gap-4">
        <AlertCircle className="h-10 w-10 text-destructive" />
        <p className="font-semibold">No se pudo cargar el menú</p>
        <Button onClick={() => window.location.reload()}>Reintentar</Button>
      </main>
    );
  }

  // First product image for the hero blur backdrop
  const heroImg = products.find(p => p.featured && p.image_url)?.image_url
    ?? products.find(p => p.image_url)?.image_url
    ?? null;

  return (
    <main className="flex-1 flex flex-col bg-background min-h-screen relative overflow-x-hidden">
      {/* ── Sticky header ── */}
      <header className="sticky top-0 z-40 bg-background/80 backdrop-blur-xl border-b border-border">
        <div className="max-w-lg mx-auto px-4 py-3 flex items-center justify-between">
          <h1 className="font-display text-xl font-semibold tracking-tight flex items-center gap-2">
            {logoUrl ? (
              <Image src={logoUrl} alt={restaurantName} width={32} height={32} className="rounded-lg object-cover h-8 w-8 ring-1 ring-black/5" />
            ) : (
              <span>🍽️</span>
            )}
            {restaurantName}
          </h1>
          <div className="flex items-center gap-2">
            {/* Toggle de idioma — solo si hay traducciones */}
            {products.some((p) => p.name_en) && (
              <button
                type="button"
                onClick={() => setLang((l) => (l === "es" ? "en" : "es"))}
                className="text-xs font-semibold px-2 py-1 rounded-md border border-border text-muted-foreground hover:text-foreground transition-colors"
                title={lang === "es" ? "Switch to English" : "Cambiar a Español"}
              >
                {lang === "es" ? "🇬🇧 EN" : "🇪🇸 ES"}
              </button>
            )}
            <ThemeToggle />
            {myOrdersCount > 0 && (
              <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setMyOrdersOpen(true)} title="Mis pedidos">
                <ClipboardList className="h-4 w-4" />
                <span className="hidden sm:inline">Mis pedidos</span>
              </Button>
            )}
            {qrOrdering && (
              <Button
                variant="outline"
                size="sm"
                className="relative gap-1.5"
                onClick={() => setCartOpen(true)}
                disabled={cartCount === 0}
              >
                <ShoppingCart className="h-4 w-4" />
                <span className="hidden sm:inline">Carrito</span>
                {cartCount > 0 && (
                  <Badge className="absolute -top-2 -right-2 h-5 w-5 rounded-full p-0 flex items-center justify-center bg-primary text-[11px] text-primary-foreground">
                    {cartCount}
                  </Badge>
                )}
              </Button>
            )}
          </div>
        </div>

        {/* Search */}
        <div className="max-w-lg mx-auto px-4 pb-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Buscar en el menú..."
              className="pl-9 h-9 bg-card/80"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                onClick={() => setSearch("")}
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* ── Servicio en la mesa ── */}
      <div className="max-w-lg mx-auto w-full px-4 pt-3">
        {customerTable ? (
          <p className="mb-1.5 text-xs text-muted-foreground">
<span className="font-semibold text-foreground">{mesaLabel(customerTable)}</span>
            {tableToken && <span className="ml-1.5 rounded bg-success/15 px-1.5 py-0.5 text-[10px] font-semibold text-success">QR</span>}
          </p>
        ) : tableRequired ? (
          <p className="mb-1.5 text-xs text-warning-foreground dark:text-warning">Escanea el QR de tu mesa para pedir y llamar al mesero.</p>
        ) : null}
        <TableService
          restaurantId={tenantId}
          table={customerTable}
          tableToken={tableToken}
          locked={!!tableToken || tableRequired}
          onTableChange={(t) => {
            setCustomerTable(t);
            if (tenantId) saveMyCustomer(tenantId, { ...getMyCustomer(tenantId), name: customerName, phone: customerPhone, table: t });
          }}
        />
      </div>

      {/* ── Category nav (hidden when searching) ── */}
      {!search && categories.length > 0 && (
        <div className="sticky top-[105px] z-30 bg-background/80 backdrop-blur-sm border-b">
          <div className="max-w-lg mx-auto px-4 py-2 flex gap-2 overflow-x-auto no-scrollbar">
            {categories.map((cat) => (
              <Button
                key={cat.id}
                variant={activeSection === cat.id ? "default" : "ghost"}
                size="sm"
                className={`shrink-0 rounded-full text-xs h-7 ${
                  activeSection === cat.id
                    ? "bg-primary hover:bg-primary/90 text-white"
                    : "text-muted-foreground"
                }`}
                onClick={() => scrollToSection(cat.id)}
              >
                {cat.name}
              </Button>
            ))}
          </div>
        </div>
      )}

      {/* ── Content ── */}
      <div className="max-w-lg mx-auto w-full px-4 pb-32 pt-5 space-y-8">
        {/* Hero */}
        {!search && (
          <div className="relative overflow-hidden rounded-2xl bg-primary text-primary-foreground shadow-soft">
            {heroImg && (
              <Image src={heroImg} alt="" fill priority className="object-cover" sizes="(max-width: 512px) 100vw, 512px" />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/35 to-black/5" />
            <div className="relative flex min-h-40 flex-col justify-end p-5 text-white">
              <p className="text-[11px] font-semibold uppercase tracking-[0.25em] text-white/75">
                {lang === "en" ? "Welcome" : "Bienvenido"}
              </p>
              <h2 className="font-display text-3xl font-medium leading-tight tracking-tight">{restaurantName}</h2>
              <p className="mt-1 text-sm text-white/80">
                {qrOrdering
                  ? (lang === "en" ? "Pick your dishes and order from your table." : "Elige tus platos y pide desde tu mesa.")
                  : (lang === "en" ? "Browse our menu." : "Explora nuestro menú.")}
              </p>
            </div>
          </div>
        )}

        {/* ── Search results ── */}
        {searchResults && (
          <section>
            <p className="text-sm text-muted-foreground mb-3">
              {searchResults.length} resultado{searchResults.length !== 1 ? "s" : ""} para &quot;{search}&quot;
            </p>
            {searchResults.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">
                No se encontraron productos
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
                {searchResults.map((p) => (
                  <ProductCard
                    key={p.id}
                    product={p}
                    readOnly={!qrOrdering}
                    lang={lang}
                    hasModifiers={!!modGroups[p.id]?.length}
                    cartItem={items.find((i) => i.product.id === p.id)}
                    onAdd={() => handleAdd(p)}
                    onInc={() => handleAdd(p)}
                    onDec={() => {
                      const ci = items.find((i) => i.product.id === p.id);
                      if (ci) updateQuantity(lineKeyOf(ci.product.id, ci.modifiers), ci.quantity - 1);
                    }}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {/* ── Full menu by category ── */}
        {!searchResults && (
          <>
            {/* Combos / Paquetes */}
            {combos.length > 0 && (
              <section>
                <SectionTitle>🎁 {lang === "en" ? "Combos & Deals" : "Combos y Paquetes"}</SectionTitle>
                <div className="grid grid-cols-1 gap-3">
                  {combos.map((c) => (
                      <Card key={c.id} className="overflow-hidden flex">
                        {c.image_url && (
                          <div className="relative w-24 shrink-0 bg-muted">
                            <Image src={c.image_url} alt={c.name} fill className="object-cover" />
                          </div>
                        )}
                        <div className="p-3 flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-display font-semibold text-sm leading-snug">{c.name}</p>
                            <Badge className="bg-gold/20 text-gold-foreground border-0 text-[11px] shrink-0">COMBO</Badge>
                          </div>
                          {c.combo_items && c.combo_items.length > 0 && (
                            <p className="text-[11px] text-muted-foreground mt-0.5 line-clamp-2">
                              {c.combo_items.map((i) => `${i.quantity}× ${i.product_name}`).join(" + ")}
                            </p>
                          )}
                          <div className="flex items-center justify-between mt-2">
                            <p className="font-display text-primary font-bold text-base tabular">${Number(c.price).toFixed(2)}</p>
                            {qrOrdering && (
                              <Button
                                size="sm"
                                className="h-7 text-xs bg-primary hover:bg-primary/90 text-white px-2.5"
                                onClick={() => addItem(comboAsProduct(c))}
                              >
                                <Plus className="h-3 w-3 mr-1" />
                                {lang === "en" ? "Add" : "Agregar"}
                              </Button>
                            )}
                          </div>
                        </div>
                      </Card>
                  ))}
                </div>
              </section>
            )}

            {/* Featured */}
            {featured.length > 0 && (
              <section>
                <SectionTitle><Star className="h-[18px] w-[18px] text-gold" fill="currentColor" /> {lang === "en" ? "Featured" : "Destacados"}</SectionTitle>
                <div className="flex gap-3 overflow-x-auto pb-2 -mx-4 px-4 snap-x no-scrollbar">
                  {featured.map((p) => (
                    <Card
                      key={p.id}
                      className="min-w-[156px] max-w-[156px] overflow-hidden shrink-0 snap-start transition-shadow hover:shadow-soft"
                    >
                      {p.image_url && (
                        <div className="relative h-24 overflow-hidden bg-muted">
                          <Image
                            src={p.image_url}
                            alt={pName(p, lang)}
                            fill
                            className="object-cover"
                          />
                        </div>
                      )}
                      <div className="p-2.5 space-y-1.5">
                        <p className="font-display font-semibold text-xs leading-snug line-clamp-2">
                          {pName(p, lang)}
                        </p>
                        <p className="font-display text-primary font-bold text-sm tabular">
                          ${p.price.toFixed(2)}
                        </p>
                        <Button
                          size="sm"
                          className="w-full h-8 text-xs"
                          onClick={() => handleAdd(p)}
                        >
                          <Plus className="h-3 w-3 mr-1" />
                          {lang === "en" ? "Add" : "Agregar"}
                        </Button>
                      </div>
                    </Card>
                  ))}
                </div>
              </section>
            )}

            {/* Category sections */}
            {productsByCategory.map(({ cat, items: catItems }) => (
              <section
                key={cat.id}
                id={`section-${cat.id}`}
                className="scroll-mt-[160px]"
              >
                <SectionTitle>{cat.name}</SectionTitle>
                {cat.description && (
                  <p className="text-sm text-muted-foreground mb-3 -mt-1">
                    {cat.description}
                  </p>
                )}
                <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
                  {catItems.map((p) => (
                    <ProductCard
                      key={p.id}
                      product={p}
                      readOnly={!qrOrdering}
                      lang={lang}
                      hasModifiers={!!modGroups[p.id]?.length}
                      cartItem={items.find((i) => i.product.id === p.id)}
                      onAdd={() => handleAdd(p)}
                      onInc={() => handleAdd(p)}
                      onDec={() => {
                        const ci = items.find((i) => i.product.id === p.id);
                        if (ci) updateQuantity(lineKeyOf(ci.product.id, ci.modifiers), ci.quantity - 1);
                      }}
                    />
                  ))}
                </div>
              </section>
            ))}
          </>
        )}
      </div>

      {/* ── Floating cart ── */}
      {qrOrdering && cartCount > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-40 bg-gradient-to-t from-background via-background/90 to-transparent px-4 pb-4 pt-6">
          <Button
            size="lg"
            className="mx-auto flex h-14 w-full max-w-lg items-center gap-3 rounded-2xl px-5 shadow-soft"
            onClick={() => setCartOpen(true)}
          >
            <span className="flex h-8 min-w-8 items-center justify-center rounded-full bg-primary-foreground/20 px-2 text-sm font-bold tabular-nums">
              {cartCount}
            </span>
            <span className="flex-1 text-left font-semibold">{lang === "en" ? "View order" : "Ver pedido"}</span>
            <span className="font-display text-lg font-semibold tabular-nums">${cartTotal.toFixed(2)}</span>
          </Button>
        </div>
      )}

      {/* ── Footer ── */}
      <footer className="bg-background/80 backdrop-blur-md border-t py-3 mt-auto">
        <p className="text-center text-xs text-muted-foreground">
          🍽️ {restaurantName} — Realiza tu pedido y sigue su estado en tiempo real
        </p>
      </footer>

      {/* ── Cart Sheet ── */}
      <Sheet open={cartOpen} onOpenChange={setCartOpen}>
        <SheetContent side="bottom" className="rounded-t-2xl max-h-[92vh] flex flex-col">
          <SheetHeader>
            <SheetTitle className="font-display text-2xl font-medium">Tu pedido <span className="text-base text-muted-foreground font-sans">· {cartCount} {cartCount === 1 ? "producto" : "productos"}</span></SheetTitle>
          </SheetHeader>

          <ScrollArea className="flex-1 px-4 mt-2">
            <div className="space-y-3 pb-2">
              {items.map((item) => {
                const key = lineKeyOf(item.product.id, item.modifiers);
                return (
                <div
                  key={key}
                  className="flex items-center gap-2 p-2 bg-muted/50 rounded-lg"
                >
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-sm truncate">{item.product.name}</p>
                    {(item.modifiers ?? []).length > 0 && (
                      <p className="text-[11px] text-muted-foreground truncate">
                        {item.modifiers!.map((m) => m.modifier_name).join(", ")}
                      </p>
                    )}
                    <p className="text-sm text-primary font-semibold">
                      ${(lineUnitPrice(item) * item.quantity).toFixed(2)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button size="icon" variant="outline" className="h-7 w-7"
                      onClick={() => updateQuantity(key, item.quantity - 1)}>
                      <Minus className="h-3 w-3" />
                    </Button>
                    <span className="w-6 text-center text-sm font-bold">{item.quantity}</span>
                    <Button size="icon" variant="outline" className="h-7 w-7"
                      onClick={() => addItem(item.product, item.modifiers)}>
                      <Plus className="h-3 w-3" />
                    </Button>
                    <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive"
                      onClick={() => removeItem(key)}>
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
                );
              })}
            </div>

            {/* Upsell: sugeridos que no están en el carrito */}
            {(() => {
              const inCart = new Set(items.map((i) => i.product.id));
              const suggestions = featured.filter((p) => !inCart.has(p.id)).slice(0, 6);
              if (suggestions.length === 0) return null;
              return (
                <div className="pt-3 pb-2">
                  <p className="text-xs font-semibold text-muted-foreground mb-2">
                    {lang === "en" ? "You might also like" : "Quizás te gustaría agregar"}
                  </p>
                  <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1">
                    {suggestions.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => handleAdd(p)}
                        className="shrink-0 w-28 text-left rounded-lg border bg-card hover:border-primary/40 transition-colors overflow-hidden"
                      >
                        {p.image_url ? (
                          <div className="relative h-16 w-full bg-muted">
                            <Image src={p.image_url} alt={pName(p, lang)} fill className="object-cover" />
                          </div>
                        ) : (
                          <div className="h-16 w-full bg-muted flex items-center justify-center text-2xl opacity-30">🍽️</div>
                        )}
                        <div className="p-1.5">
                          <p className="text-[11px] font-medium leading-tight line-clamp-1">{pName(p, lang)}</p>
                          <p className="text-[11px] text-primary font-bold">+${p.price.toFixed(2)}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}
          </ScrollArea>

          <SheetFooter className="flex-col gap-3 px-4 pt-3">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Tu nombre (opcional)</Label>
                <Input
                  placeholder="Ej: María"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="mt-1 h-9"
                />
              </div>
              <div>
                <Label className="text-xs">{tableToken ? "Mesa (de tu QR)" : tableRequired ? "Mesa" : "Mesa (opcional)"}</Label>
                <Input
                  placeholder={tableRequired && !tableToken ? "Escanea el QR" : "Ej: 3"}
                  value={customerTable}
                  onChange={(e) => setCustomerTable(e.target.value)}
                  readOnly={!!tableToken || tableRequired}
                  className={`mt-1 h-9 ${tableToken ? "bg-muted font-semibold" : ""}`}
                />
              </div>
            </div>
            <div>
              <Label className="text-xs">Teléfono (opcional)</Label>
              <Input
                type="tel"
                placeholder="Ej: 555 123 4567"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                className="mt-1 h-9"
              />
            </div>
            <Input
              placeholder="Notas especiales..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="h-9"
            />

            {/* Suggested tip */}
            {qrTip && (
              <div>
                <Label className="text-xs">¿Agregar propina?</Label>
                <div className="grid grid-cols-4 gap-1.5 mt-1">
                  {[0, 10, 15, 20].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setTipPct(pct)}
                      className={`py-2 rounded-lg border text-sm font-medium transition-all ${
                        tipPct === pct
                          ? "bg-primary/10 border-primary text-primary"
                          : "border-border text-muted-foreground hover:border-foreground/30"
                      }`}
                    >
                      {pct === 0 ? "No" : `${pct}%`}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <Separator />
            <div className="space-y-1 text-sm">
              <div className="flex justify-between text-muted-foreground">
                <span>Subtotal</span>
                <span>${cartSubtotal.toFixed(2)}</span>
              </div>
              {tipValue > 0 && (
                <div className="flex justify-between text-muted-foreground">
                  <span>Propina ({tipPct}%)</span>
                  <span>+${tipValue.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between items-center font-bold text-lg pt-1">
                <span>Total</span>
                <span className="text-primary">${cartTotal.toFixed(2)}</span>
              </div>
            </div>
            {tableRequired && !tableToken && (
              <p className="rounded-lg bg-warning/15 px-3 py-2 text-center text-sm text-warning-foreground dark:text-warning">
                Para pedir, escanea el código QR que está en tu mesa.
              </p>
            )}
            <Button
              className="w-full bg-primary hover:bg-primary/90 text-white"
              size="lg"
              disabled={placing || (tableRequired && !tableToken)}
              onClick={() => placeOrder(false)}
            >
              {placing && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {placing ? "Confirmando..." : "Confirmar Pedido"}
            </Button>
            {onlinePayment && (
              <Button
                variant="outline"
                className="w-full"
                size="lg"
                disabled={placing || (tableRequired && !tableToken)}
                onClick={() => placeOrder(true)}
              >
                <CreditCard className="h-4 w-4 mr-2" />
                Pagar con MercadoPago
              </Button>
            )}
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {pickerProduct && (
        <ModifierPicker
          product={pickerProduct}
          groups={modGroups[pickerProduct.id] ?? []}
          onConfirm={(mods: SelectedModifier[]) => {
            addItem(pickerProduct, mods);
            setPickerProduct(null);
          }}
          onClose={() => setPickerProduct(null)}
        />
      )}

      {tenantId && (
        <MyOrdersSheet
          restaurantId={tenantId}
          open={myOrdersOpen}
          onOpenChange={setMyOrdersOpen}
          onRepeat={repeatOrder}
          canOrder={qrOrdering}
        />
      )}
    </main>
  );
}

// ── Helpers ────────────────────────────────────────────────────────────────

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="font-display text-xl font-medium tracking-tight mb-3 flex items-center gap-2">
      {children}
    </h3>
  );
}

function ProductCard({
  product: p,
  cartItem,
  hasModifiers,
  readOnly,
  lang,
  onAdd,
  onInc,
  onDec,
}: {
  product: Product;
  cartItem: { quantity: number } | undefined;
  hasModifiers?: boolean;
  readOnly?: boolean;
  lang: Lang;
  onAdd: () => void;
  onInc: () => void;
  onDec: () => void;
}) {
  const [justAdded, setJustAdded] = useState(false);
  const name = pName(p, lang);
  const desc = pDesc(p, lang);
  const tags = (p.tags ?? []).map((v) => TAG_BY_VALUE.get(v)).filter(Boolean);
  const hasDetail =
    !!desc || tags.length > 0 || !!p.allergens || !!p.calories || !!p.portion_size;

  const handleAdd = () => {
    onAdd();
    setJustAdded(true);
    setTimeout(() => setJustAdded(false), 800);
    // Haptic feedback if supported
    if (typeof navigator !== "undefined" && navigator.vibrate) {
      navigator.vibrate(50);
    }
  };

  return (
    <Card className="group overflow-hidden transition-shadow hover:shadow-soft flex flex-col">
      {/* Image → detail sheet */}
      <Dialog>
        <DialogTrigger className="relative block w-full aspect-[4/3] bg-muted overflow-hidden shrink-0 cursor-pointer group-hover:bg-muted/70 transition-colors text-4xl">
          {p.image_url ? (
            <Image src={p.image_url} alt={name} fill className="object-cover group-hover:scale-105 transition-transform duration-500" />
          ) : (
            <span className="absolute inset-0 flex items-center justify-center opacity-30">
              🍽️
            </span>
          )}
          {p.featured && (
            <Badge className="absolute top-1.5 left-1.5 bg-primary text-primary-foreground text-[11px] px-1.5 py-0 shadow-sm gap-1">
              <Star className="h-2.5 w-2.5" fill="currentColor" /> {lang === "en" ? "Featured" : "Destacado"}
            </Badge>
          )}
          <span className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/40 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
          <span className="absolute bottom-1.5 right-1.5 bg-black/50 text-white rounded-full p-1 opacity-0 group-hover:opacity-100 transition-opacity">
            <ZoomIn className="h-3.5 w-3.5" />
          </span>
        </DialogTrigger>
        <DialogContent className="sm:max-w-md p-0 overflow-hidden">
          <DialogTitle className="sr-only">{name}</DialogTitle>
          <div className="relative aspect-video w-full bg-muted">
            {p.image_url ? (
              <Image src={p.image_url} alt={name} fill className="object-cover" />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center text-6xl opacity-30">🍽️</div>
            )}
          </div>
          <div className="p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <h3 className="font-display font-bold text-xl leading-tight">{name}</h3>
              <p className="text-primary font-bold text-xl tabular-nums shrink-0">${p.price.toFixed(2)}</p>
            </div>
            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => (
                  <span key={t!.value} className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${t!.className}`}>
                    {t!.emoji} {lang === "en" ? t!.label_en : t!.label}
                  </span>
                ))}
              </div>
            )}
            {desc && <p className="text-sm text-muted-foreground leading-relaxed">{desc}</p>}
            {(p.calories || p.portion_size) && (
              <div className="flex gap-4 text-xs text-muted-foreground">
                {p.calories ? <span><strong className="text-foreground">{p.calories}</strong> kcal</span> : null}
                {p.portion_size ? <span>{p.portion_size}</span> : null}
              </div>
            )}
            {p.allergens && (
              <p className="text-xs text-warning dark:text-warning bg-warning/10 dark:bg-warning/30 border border-warning/30 dark:border-warning/30 rounded-lg px-2.5 py-1.5">
                ⚠️ {lang === "en" ? "Allergens" : "Alérgenos"}: {p.allergens}
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <div className="p-3 flex flex-col flex-1 gap-1.5">
        <div className="flex-1">
          <div className="flex items-start gap-1">
            <p className="font-display font-semibold text-sm leading-snug flex-1">{name}</p>
          </div>
          {/* Tag badges (emoji compactos) */}
          {tags.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-1">
              {tags.slice(0, 3).map((t) => (
                <span key={t!.value} className={`text-[11px] px-1.5 py-0.5 rounded font-medium ${t!.className}`} title={lang === "en" ? t!.label_en : t!.label}>
                  {t!.emoji}
                </span>
              ))}
            </div>
          )}
          {desc && (
            <p className="text-[11px] text-muted-foreground line-clamp-2 mt-1 leading-relaxed">
              {desc}
              {hasDetail && <span className="text-primary"> · {lang === "en" ? "more" : "ver más"}</span>}
            </p>
          )}
        </div>

        <div className="space-y-2 pt-1">
          <p className="font-display text-primary font-semibold text-lg leading-none tabular">${p.price.toFixed(2)}</p>
          {readOnly ? null : cartItem && !hasModifiers ? (
            <div className="flex h-9 items-center justify-between rounded-lg border bg-background">
              <button type="button" aria-label="Quitar uno" className="flex h-9 w-10 items-center justify-center text-muted-foreground hover:text-foreground" onClick={onDec}>
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="text-sm font-semibold tabular-nums">{cartItem.quantity}</span>
              <button type="button" aria-label="Agregar uno" className="flex h-9 w-10 items-center justify-center text-muted-foreground hover:text-foreground" onClick={onInc}>
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <Button
              size="sm"
              className={`h-9 w-full text-xs transition-all active:scale-95 ${
                justAdded ? "bg-success text-success-foreground hover:bg-success/90" : ""
              }`}
              onClick={handleAdd}
            >
              {justAdded ? (
                <>
                  <Check className="h-3 w-3 mr-1" />
                  {lang === "en" ? "Added" : "Agregado"}
                </>
              ) : (
                <>
                  <Plus className="h-3 w-3 mr-1" />
                  {hasModifiers ? (lang === "en" ? "Choose" : "Elegir") : (lang === "en" ? "Add" : "Agregar")}
                </>
              )}
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
