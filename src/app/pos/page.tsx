"use client";

import { OpsNav } from "@/components/ops-nav";

import { useEffect, useState, useRef, useSyncExternalStore } from "react";
import Image from "next/image";
import { createClient } from "@/lib/supabase/client";
import { Category, Product, Order, ModifierGroup, SelectedModifier, NCFType, DocType, type PaymentTender, type Shift } from "@/lib/types";
import { OpenShiftCard } from "@/components/cash/open-shift";
import { CashierLock, type Cashier } from "@/components/cash/cashier-lock";
import { Lock } from "lucide-react";
import { CashDialog } from "@/components/cash/cash-dialog";
import { Wallet } from "lucide-react";
import {
  ShoppingBag,
  Plus,
  Minus,
  Trash2,
  Search,
  Loader2,
  AlertCircle,
  QrCode,
  Clock,
  ChefHat,
  CheckCircle2,
  XCircle,
  ReceiptText,
  ChevronDown,
  LayoutGrid,
  List,
  Star,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Receipt, type PaymentMethod } from "@/components/receipt";
import { buildKitchenTicket, autoPrintEscPos } from "@/lib/escpos";
import { BillingModal } from "@/components/billing-modal";
import { LowStockAlert } from "@/components/low-stock-alert";
import { ModifierPicker } from "@/components/modifier-picker";
import { ManagerPinDialog } from "@/components/manager-pin-dialog";
import { useCartStore, lineKeyOf, lineUnitPrice } from "@/lib/store";
import { queueOrder, flushQueue, queuedCount, onQueueChange } from "@/lib/offline-queue";
import { WifiOff, CloudUpload } from "lucide-react";
import { toast } from "sonner";
import { useTenantId } from "@/lib/tenant-client";
import { money, paymentDetailsFromPeople, personPayments, validateMixedPayment } from "@/lib/pos-payments";

type Tab = "sell" | "orders";

const QR_STATUS: Record<string, { label: string; color: string; icon: React.ElementType }> = {
  pending: { label: "Pendiente", color: "bg-warning/10 text-warning", icon: Clock },
  preparing: { label: "Preparando", color: "bg-info/10 text-info", icon: ChefHat },
  ready: { label: "Listo", color: "bg-success/10 text-success", icon: CheckCircle2 },
  delivered: { label: "Entregado", color: "bg-muted text-foreground", icon: CheckCircle2 },
  cancelled: { label: "Cancelado", color: "bg-destructive/10 text-destructive", icon: XCircle },
};

const QR_FILTER_OPTS = [
  { value: "all", label: "Todas" },
  { value: "pending", label: "Pendientes" },
  { value: "preparing", label: "Preparando" },
  { value: "ready", label: "Listos" },
  { value: "delivered", label: "Entregados" },
];

// Preferencia de vista del catálogo, guardada en este equipo.
const VIEW_KEY = "aurafood-pos-view";
const viewListeners = new Set<() => void>();
function readView(): "grid" | "list" {
  try { return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid"; } catch { return "grid"; }
}
function writeView(v: "grid" | "list") {
  try { localStorage.setItem(VIEW_KEY, v); } catch { /* sin storage */ }
  viewListeners.forEach((l) => l());
}
function subscribeView(l: () => void) {
  viewListeners.add(l);
  return () => { viewListeners.delete(l); };
}

const TOP_CATEGORY = "__top";

/** Minúsculas y sin tildes, para que "clasica" encuentre "Clásica". */
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export default function POSPage() {
  // ── Sell tab state ─────────────────────────────────────────
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [errorProducts, setErrorProducts] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerTable, setCustomerTable] = useState(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("mesa") ?? "";
  });
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [customerLookup, setCustomerLookup] = useState<{ name: string; total_orders: number; total_spent: number; loyalty_points: number } | null>(null);
  const [notes, setNotes] = useState("");
  const [sending, setSending] = useState(false);
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [amountPaid, setAmountPaid] = useState("");
  const [splitAmounts, setSplitAmounts] = useState({ cash: "", card: "", transfer: "" });
  const [splitPeople, setSplitPeople] = useState(1);
  const [receiptPay, setReceiptPay] = useState<{ method: PaymentMethod; amountPaid?: number } | null>(null);
  // Panel derecho en dos pasos: revisar la orden → cobrar
  const [checkoutStep, setCheckoutStep] = useState<"order" | "pay">("order");
  const [personMethods, setPersonMethods] = useState<PaymentTender[]>(["cash"]);
  const [topIds, setTopIds] = useState<string[]>([]);
  const viewMode = useSyncExternalStore(subscribeView, readView, () => "grid" as const);
  const searchRef = useRef<HTMLInputElement>(null);
  const [discountPercent, setDiscountPercent] = useState("");
  const [tipAmount, setTipAmount] = useState("");
  // Turno del cajero que tiene la sesión (cada cajero cuadra su propia caja)
  const [currentShift, setCurrentShift] = useState<Shift | null>(null);
  const [shiftChecked, setShiftChecked] = useState(false);
  // Cajero identificado en ESTA terminal (por código). Puede ser distinto
  // del usuario con el que se inició sesión en el equipo.
  const [cashier, setCashier] = useState<Cashier | null>(null);
  const [cashierReady, setCashierReady] = useState(false);
  const [sessionUser, setSessionUser] = useState<Cashier | null>(null);
  const [cashOpen, setCashOpen] = useState(false);
  const [shiftJustClosed, setShiftJustClosed] = useState(false);
  const currentShiftId = currentShift?.id ?? null;
  const [modGroups, setModGroups] = useState<Record<string, ModifierGroup[]>>({});
  const [pickerProduct, setPickerProduct] = useState<Product | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [pendingSync, setPendingSync] = useState(0);
  const [taxCfg, setTaxCfg] = useState({ enabled: false, rate: 0, inclusive: true });
  const [autoPrintKitchen, setAutoPrintKitchen] = useState(false);
  const [loyaltyCfg, setLoyaltyCfg] = useState({ enabled: false, pointsPerCurrency: 1 });
  const [orderType, setOrderType] = useState<"dine_in" | "takeout" | "delivery">("dine_in");
  const [ncfType, setNcfType] = useState<NCFType>("B02");
  const [ncfCustomerRnc, setNcfCustomerRnc] = useState("");
  const [ncfCustomerRazonSocial, setNcfCustomerRazonSocial] = useState("");
  const [ncfCustomerDocType, setNcfCustomerDocType] = useState<DocType>("rnc");
  const [pinTarget86, setPinTarget86] = useState<Product | null>(null);

  // ── Orders tab state ────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<Tab>("sell");
  const [qrOrders, setQrOrders] = useState<Order[]>([]);
  const [qrLoading, setQrLoading] = useState(false);
  const [qrFilter, setQrFilter] = useState("all");
  // billingOrders: [] = no billing open, [order] = single, [o1,o2…] = mesa completa
  const [billingOrders, setBillingOrders] = useState<Order[]>([]);
  const [billingReceipt, setBillingReceipt] = useState<{
    paymentMethod: PaymentMethod;
    amountPaid?: number;
  } | null>(null);
  const qrChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  const { items, addItem, updateQuantity, clearCart, total, count } = useCartStore();
  const supabase = createClient();
  const { tenantId, error: tenantError, resolving: tenantResolving } = useTenantId();

  // Si el hook falla resolviendo el tenant, mostrar error claro
  useEffect(() => {
    if (tenantError) {
      setErrorProducts(true);
      setLoadingProducts(false);
    }
  }, [tenantError]);
  // Espera defensiva: si tras 5s el tenant sigue sin resolver, error
  useEffect(() => {
    if (!tenantResolving) return;
    const id = setTimeout(() => {
      if (tenantResolving) {
        setErrorProducts(true);
        setLoadingProducts(false);
      }
    }, 5000);
    return () => clearTimeout(id);
  }, [tenantResolving]);

  // ── Load products ───────────────────────────────────────────
  useEffect(() => {
    if (!tenantId) return;
    async function load() {
      try {
        const [catRes, prodRes] = await Promise.all([
          supabase.from("categories").select("*").eq("restaurant_id", tenantId).eq("active", true).order("sort_order"),
          supabase.from("products").select("*").eq("restaurant_id", tenantId).eq("available", true).order("sort_order"),
        ]);
        if (catRes.error) throw catRes.error;
        if (prodRes.error) throw prodRes.error;
        if (catRes.data) {
          setCategories(catRes.data);
          if (catRes.data.length > 0) setActiveCategory(catRes.data[0].id);
        }
        if (prodRes.data) setProducts(prodRes.data);
      } catch {
        setErrorProducts(true);
      } finally {
        setLoadingProducts(false);
      }
    }
    load();
    loadModifiers();
  }, [tenantId]);

  // ── Load modifier groups mapped per product ────────────────
  async function loadModifiers() {
    if (!tenantId) return;
    const { data, error } = await supabase
      .from("product_modifier_groups")
      .select("product_id, modifier_groups(*, modifiers(*))")
      .eq("restaurant_id", tenantId);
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

  // Más vendidos: la base agrega solamente las órdenes entregadas.
  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    (async () => {
      const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
      const { data, error } = await supabase.rpc("top_selling_products", {
        p_restaurant_id: tenantId,
        p_since: since,
      });
      if (cancelled || error || !data) return;
      setTopIds((data as { product_id: string | null }[])
        .map((row) => row.product_id)
        .filter((id): id is string => Boolean(id)));
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  // Atajos de teclado (solo en la pestaña Vender y sin diálogos abiertos)
  //   /  o F2      → buscar
  //   Enter        → (en el buscador) agrega el primer resultado
  //   Esc          → limpia la búsqueda
  //   F4           → efectivo, importe exacto
  //   Ctrl+Enter / F9 → cobrar
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (activeTab !== "sell" || receiptOrder || pickerProduct) return;
      if (document.querySelector('[role="dialog"], [data-slot="dialog-content"]')) return;
      const t = e.target as HTMLElement;
      const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable;
      const inSearch = t === searchRef.current;

      if ((e.key === "/" && !typing) || e.key === "F2") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (e.key === "Escape" && inSearch) {
        setSearch("");
        searchRef.current?.blur();
      } else if (e.key === "Enter" && inSearch && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        if (filtered[0]) {
          handleAddProduct(filtered[0]);
          setSearch("");
        }
      } else if (e.key === "F4") {
        e.preventDefault();
        setPaymentMethod("cash");
        setAmountPaid(orderTotal.toFixed(2));
        setCheckoutStep("pay");
      } else if ((e.key === "Enter" && (e.ctrlKey || e.metaKey)) || e.key === "F9") {
        e.preventDefault();
        if (!sending && items.length > 0) submitOrder();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function handleAddProduct(p: Product) {
    if (modGroups[p.id]?.length) setPickerProduct(p);
    else addItem(p);
  }

  // Mark a product as out of stock (86) — hides it from POS + menu
  async function markUnavailable(p: Product) {
    setProducts((prev) => prev.filter((x) => x.id !== p.id));
    const { error } = await supabase
      .from("products")
      .update({ available: false })
      .eq("id", p.id);
    if (error) {
      toast.error("No se pudo agotar");
      setProducts((prev) => [...prev, p].sort((a, b) => a.sort_order - b.sort_order));
    } else {
      toast.success(`${p.name} marcado como agotado`, {
        action: {
          label: "Deshacer",
          onClick: async () => {
            await supabase.from("products").update({ available: true }).eq("id", p.id);
            setProducts((prev) => [...prev, p].sort((a, b) => a.sort_order - b.sort_order));
          },
        },
      });
    }
  }

  // ── Turno abierto del cajero identificado ──────────────────
  useEffect(() => {
    if (!tenantId || !cashierReady) return;
    if (!cashier) { setCurrentShift(null); setShiftChecked(true); return; }
    let cancelled = false;
    setShiftChecked(false);
    (async () => {
      const { data } = await supabase
        .from("shifts")
        .select("*")
        .eq("restaurant_id", tenantId)
        .eq("user_id", cashier.id)
        .eq("status", "open")
        .order("opened_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (cancelled) return;
      setCurrentShift((data as Shift) ?? null);
      setShiftChecked(true);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, cashier?.id, cashierReady]);

  function selectCashier(c: Cashier | null) {
    setCashier(c);
    try {
      if (c) localStorage.setItem(`aurafood-cashier:${tenantId}`, JSON.stringify(c));
      else localStorage.removeItem(`aurafood-cashier:${tenantId}`);
    } catch { /* sin storage */ }
  }

  // Bloqueo automático tras 15 minutos sin actividad
  useEffect(() => {
    if (!cashier) return;
    let last = Date.now();
    const touch = () => { last = Date.now(); };
    window.addEventListener("pointerdown", touch);
    window.addEventListener("keydown", touch);
    const timer = window.setInterval(() => {
      if (Date.now() - last > 15 * 60_000) selectCashier(null);
    }, 30_000);
    return () => {
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cashier?.id]);

  // ── Load current open shift ─────────────────────────────────
  useEffect(() => {
    if (!tenantId) return;
    // Cajero recordado en esta terminal + usuario de la sesión
    (async () => {
      try {
        const saved = localStorage.getItem(`aurafood-cashier:${tenantId}`);
        if (saved) setCashier(JSON.parse(saved));
      } catch { /* sin storage */ }
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: prof } = await supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle();
        setSessionUser({ id: user.id, name: prof?.display_name || user.email || "Usuario" });
      }
      setCashierReady(true);
    })();

    async function loadTaxCfg() {
      const { data } = await supabase
        .from("settings")
        .select("tax_enabled, tax_rate, tax_inclusive, auto_print_kitchen, loyalty_enabled, loyalty_points_per_currency")
        .eq("restaurant_id", tenantId)
        .maybeSingle();
      if (data) {
        setTaxCfg({
          enabled: !!data.tax_enabled,
          rate: Number(data.tax_rate) || 0,
          inclusive: data.tax_inclusive ?? true,
        });
        setAutoPrintKitchen(!!data.auto_print_kitchen);
        setLoyaltyCfg({
          enabled: !!data.loyalty_enabled,
          pointsPerCurrency: Number(data.loyalty_points_per_currency) || 1,
        });
      }
    }
    loadTaxCfg();
  }, [tenantId]);

  // ── Always-on alert for incoming QR orders (any tab) ───────
  useEffect(() => {
    const ch = supabase
      .channel("pos-qr-incoming")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "orders", filter: "source=eq.qr" },
        (payload) => {
          const o = payload.new as Order;
          try {
            const ctx = new (window.AudioContext ||
              (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.frequency.value = 880;
            gain.gain.value = 0.25;
            osc.start();
            osc.stop(ctx.currentTime + 0.25);
          } catch {}
          toast.info(
            `🔔 Nueva orden QR${o.customer_table ? ` — Mesa ${o.customer_table}` : ""}`,
            { duration: 6000 }
          );
        }
      )
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, []);

  // ── Online/offline tracking + auto-sync queued orders ──────
  useEffect(() => {
    setIsOnline(navigator.onLine);
    setPendingSync(queuedCount());

    async function trySync() {
      setIsOnline(navigator.onLine);
      setPendingSync(queuedCount());
      if (navigator.onLine && queuedCount() > 0) {
        const n = await flushQueue(supabase);
        if (n > 0) {
          toast.success(`${n} orden${n > 1 ? "es" : ""} sincronizada${n > 1 ? "s" : ""}`);
          setPendingSync(queuedCount());
        }
      }
    }

    const off = onQueueChange(trySync);
    trySync();
    const interval = setInterval(trySync, 15000);
    return () => { off(); clearInterval(interval); };
  }, []);

  // ── Warn before leaving with items in the cart ─────────────
  useEffect(() => {
    function beforeUnload(e: BeforeUnloadEvent) {
      if (items.length > 0) {
        e.preventDefault();
        e.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [items.length]);

  // ── Load QR orders when tab is active ──────────────────────
  async function loadQROrders() {
    if (!tenantId) return;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const { data } = await supabase
      .from("orders")
      .select("*, order_items(*)")
      .eq("restaurant_id", tenantId)
      .eq("source", "qr")
      .gte("created_at", today.toISOString())
      .order("created_at", { ascending: false });
    if (data) setQrOrders(data);
    setQrLoading(false);
  }

  useEffect(() => {
    if (activeTab !== "orders") {
      if (qrChannelRef.current) {
        supabase.removeChannel(qrChannelRef.current);
        qrChannelRef.current = null;
      }
      return;
    }
    if (!tenantId) return;
    setQrLoading(true);
    loadQROrders();

    const ch = supabase
      .channel("pos-qr-orders")
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, () =>
        loadQROrders()
      )
      .subscribe();
    qrChannelRef.current = ch;

    return () => {
      supabase.removeChannel(ch);
      qrChannelRef.current = null;
    };
  }, [activeTab, tenantId]);

  // ── Sell helpers ────────────────────────────────────────────
  const subtotal = total();
  const orderCount = count();
  const discPct = Math.min(100, Math.max(0, parseFloat(discountPercent) || 0));
  const discountAmount = +(subtotal * (discPct / 100)).toFixed(2);
  const tip = Math.max(0, parseFloat(tipAmount) || 0);
  const taxableBase = +(subtotal - discountAmount).toFixed(2);
  // Tax added on top only when enabled AND exclusive mode
  const taxOnTop = taxCfg.enabled && !taxCfg.inclusive
    ? +(taxableBase * (taxCfg.rate / 100)).toFixed(2)
    : 0;
  const orderTotal = +(taxableBase + taxOnTop + tip).toFixed(2);
  const paid = parseFloat(amountPaid);
  const step: "order" | "pay" = items.length === 0 ? "order" : checkoutStep;

  const activePersonMethods = Array.from({ length: splitPeople }, (_, index) => personMethods[index] ?? "cash");
  const peoplePayments = personPayments(orderTotal, activePersonMethods);
  const peopleDetails = paymentDetailsFromPeople(peoplePayments);
  const manualPayment = validateMixedPayment(orderTotal, splitAmounts);
  const isSplitBill = splitPeople > 1;
  const splitNum = isSplitBill ? peopleDetails : manualPayment;
  const splitRemaining = isSplitBill ? 0 : manualPayment.remaining;
  const splitChange = isSplitBill ? 0 : manualPayment.change;
  const splitOverpaidNonCash = !isSplitBill && splitChange > splitNum.cash + 0.009;
  const splitValid = isSplitBill || manualPayment.valid;
  const effectivePaymentMethod: PaymentMethod = isSplitBill ? "mixed" : paymentMethod;

  // Más vendidos (últimos 30 días); si aún no hay ventas, los destacados
  const topProducts: Product[] = topIds.length
    ? (topIds.map((id) => products.find((p) => p.id === id)).filter(Boolean) as Product[])
    : products.filter((p) => p.featured).slice(0, 8);

  const filtered = (search
    ? products.filter((p) => fold(p.name).includes(fold(search)))
    : activeCategory === TOP_CATEGORY
      ? topProducts
      : products.filter((p) => !activeCategory || p.category_id === activeCategory));

  function setSplitCount(nextCount: number) {
    const next = Math.max(1, Math.min(20, nextCount));
    setSplitPeople(next);
    setPersonMethods((current) => Array.from({ length: next }, (_, index) => current[index] ?? "cash"));
    if (next > 1) setPaymentMethod("mixed");
  }

  function selectPaymentMethod(method: PaymentMethod) {
    setPaymentMethod(method);
    if (method !== "mixed") setSplitCount(1);
  }

  // ── CRM: lookup customer by phone ──────────────────────────
  async function lookupCustomer(phone: string) {
    const clean = phone.replace(/\D/g, "");
    if (clean.length < 7) { setCustomerLookup(null); setCustomerId(null); return; }
    const { data } = await supabase
      .from("customers")
      .select("id, name, total_orders, total_spent, loyalty_points")
      .eq("phone", clean)
      .maybeSingle();
    if (data) {
      setCustomerId(data.id);
      setCustomerLookup({
        name: data.name ?? "",
        total_orders: data.total_orders,
        total_spent: Number(data.total_spent),
        loyalty_points: Number(data.loyalty_points) || 0,
      });
      if (data.name && !customerName) setCustomerName(data.name);
    } else {
      setCustomerLookup(null);
      setCustomerId(null);
    }
  }

  async function submitOrder() {
    if (items.length === 0) return;
    if (!currentShiftId && (typeof navigator === "undefined" || navigator.onLine)) {
      toast.error("Abre tu turno de caja antes de cobrar");
      return;
    }
    if (effectivePaymentMethod === "mixed" && !splitValid) {
      toast.error(
        splitOverpaidNonCash
          ? "El cambio solo puede salir del efectivo: revisa los montos de tarjeta y transferencia."
          : `Falta cubrir $${splitRemaining.toFixed(2)} del pago mixto.`
      );
      return;
    }
    setSending(true);

    // Upsert customer if phone present (skip when offline)
    let cId = customerId;
    const cleanPhone = customerPhone.replace(/\D/g, "");
    if (cleanPhone.length >= 7 && (typeof navigator === "undefined" || navigator.onLine)) {
      const { data } = await supabase
        .from("customers")
        .upsert({ phone: cleanPhone, name: customerName || null }, { onConflict: "phone" })
        .select("id, loyalty_points")
        .single();
      if (data?.id) {
        cId = data.id;
        // Accrue loyalty points
        if (loyaltyCfg.enabled) {
          const earned = Math.round(orderTotal * loyaltyCfg.pointsPerCurrency);
          if (earned > 0) {
            await supabase
              .from("customers")
              .update({ loyalty_points: (Number(data.loyalty_points) || 0) + earned })
              .eq("id", data.id);
            toast.success(`🎁 +${earned} puntos para ${customerName || "el cliente"}`);
          }
        }
      }
    }

    const locationId = typeof window !== "undefined"
      ? localStorage.getItem("aurafood-active-location") : null;

    // Assign NCF (only online)
    let ncfNumber: string | null = null;
    if (typeof navigator !== "undefined" && navigator.onLine && tenantId) {
      try {
        const { data, error } = await supabase.rpc("assign_ncf", {
          p_restaurant_id: tenantId,
          p_tipo: ncfType,
        });
        if (error) throw error;
        ncfNumber = data;
      } catch {
        toast.warning("Sin secuencia NCF disponible — orden sin comprobante");
      }
    }

    const ncfNeedsCustomer = ncfType === "B01" || ncfType === "B14" || ncfType === "B15";

    // Build payloads once (reused for online insert and offline queue)
    const orderPayload = {
      customer_name: customerName || null,
      customer_phone: cleanPhone || null,
      customer_id: cId,
      location_id: locationId,
      customer_table: customerTable || null,
      status: "pending",
      subtotal,
      discount_percent: discPct,
      discount_amount: discountAmount,
      tip,
      total: orderTotal,
      payment_method: effectivePaymentMethod,
      ...(effectivePaymentMethod === "mixed"
        ? {
            // Solo el desglose (sin los campos internos de validación)
            payment_details: {
              cash: splitNum.cash,
              card: splitNum.card,
              transfer: splitNum.transfer,
              change: splitChange,
              ...(isSplitBill ? { people: peoplePayments } : {}),
            },
          }
        : {}),
      order_type: orderType,
      shift_id: currentShiftId,
      notes: notes || null,
      source: "pos",
      restaurant_id: tenantId,
      ncf: ncfNumber,
      ncf_type: ncfType,
      ncf_issued_at: ncfNumber ? new Date().toISOString() : null,
      customer_rnc: ncfNeedsCustomer ? ncfCustomerRnc || null : null,
      customer_razon_social: ncfNeedsCustomer ? ncfCustomerRazonSocial || null : null,
      customer_doc_type: ncfNeedsCustomer ? ncfCustomerDocType : null,
    };
    const baseItems = items.map((i) => {
      const unit = lineUnitPrice(i);
      const modNote = (i.modifiers ?? []).map((m) => m.modifier_name).join(", ");
      const fullNote = [modNote, i.notes].filter(Boolean).join(" · ");
      return {
        restaurant_id: tenantId,
        product_id: i.product.id,
        product_name: i.product.name,
        quantity: i.quantity,
        unit_price: unit,
        subtotal: unit * i.quantity,
        notes: fullNote || null,
      };
    });
    const consumeList = items.map((i) => ({ product_id: i.product.id, quantity: i.quantity }));

    function resetForm() {
      clearCart();
      setCustomerName("");
      setCustomerPhone("");
      setCustomerLookup(null);
      setCustomerId(null);
      setCustomerTable("");
      setNotes("");
      setAmountPaid("");
      setPaymentMethod("cash");
      setCheckoutStep("order");
      setSplitAmounts({ cash: "", card: "", transfer: "" });
      setSplitPeople(1);
      setPersonMethods(["cash"]);
      setDiscountPercent("");
      setTipAmount("");
      setOrderType("dine_in");
      setNcfType("B02");
      setNcfCustomerRnc("");
      setNcfCustomerRazonSocial("");
      setNcfCustomerDocType("rnc");
    }

    // ── Offline: queue locally, sync on reconnect ──
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      queueOrder({
        localId: crypto.randomUUID(),
        order: orderPayload,
        items: baseItems,
        consume: consumeList,
      });
      toast.success("Sin conexión: orden guardada, se enviará al reconectar", { duration: 6000 });
      resetForm();
      setSending(false);
      return;
    }

    try {
      const { data: order, error: orderError } = await supabase
        .from("orders")
        .insert(orderPayload)
        .select("*, order_items(*)")
        .single();

      if (orderError) throw orderError;

      const lineItems = baseItems.map((it) => ({ ...it, order_id: order.id }));

      const { data: insertedItems, error: itemsError } = await supabase
        .from("order_items")
        .insert(lineItems)
        .select("*");
      if (itemsError) throw itemsError;

      const fullOrder: Order = { ...order, order_items: insertedItems };
      // El formulario se limpia enseguida: guardamos el pago tal como se cobró
      setReceiptPay({
        method: effectivePaymentMethod,
        amountPaid: effectivePaymentMethod === "cash" && amountPaid ? paid : undefined,
      });
      setReceiptOrder(fullOrder);
      toast.success(`Orden #${order.order_number} creada`);

      // Auto-print kitchen comanda if enabled
      if (autoPrintKitchen) {
        try {
          const printed = await autoPrintEscPos(buildKitchenTicket(fullOrder));
          if (!printed) toast.info("Comanda lista — empareja la impresora en Ajustes");
        } catch { /* ignore print errors */ }
      }

      // Deduct inventory stock and check for low-stock alerts
      fetch("/api/inventory/consume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: order.id, items: consumeList }),
      })
        .then((r) => r.json())
        .then((data) => {
          if (data.lowStock?.length > 0) {
            const names = data.lowStock
              .map((i: { name: string; stock: number; unit: string; min_stock: number }) =>
                `${i.name} (${i.stock.toFixed(0)} ${i.unit})`
              )
              .join(", ");
            toast.warning(`⚠️ Stock bajo: ${names}`, { duration: 8000 });
          }
        })
        .catch(() => {});
      resetForm();
    } catch {
      toast.error("Error al crear la orden");
    } finally {
      setSending(false);
    }
  }

  // ── QR orders helpers ───────────────────────────────────────
  const filteredQR =
    qrFilter === "all" ? qrOrders : qrOrders.filter((o) => o.status === qrFilter);

  const pendingCount = qrOrders.filter((o) =>
    ["pending", "ready"].includes(o.status)
  ).length;

  // Group filtered orders by table (null table → own bucket per order id)
  const tableGroups: { key: string; label: string; orders: Order[] }[] = [];
  const seen = new Set<string>();
  for (const order of filteredQR) {
    const key = order.customer_table ?? `__${order.id}`;
    if (!seen.has(key)) {
      seen.add(key);
      tableGroups.push({
        key,
        label: order.customer_table ? `Mesa ${order.customer_table}` : "Sin mesa",
        orders: filteredQR.filter(
          (o) => (o.customer_table ?? `__${o.id}`) === key
        ),
      });
    }
  }

  // Merge multiple orders into one virtual receipt
  function mergeOrders(orders: Order[]): Order {
    if (orders.length === 1) return orders[0];
    return {
      ...orders[0],
      customer_name: null,
      total: orders.reduce((s, o) => s + Number(o.total), 0),
      notes: null,
      order_items: orders.flatMap((o) => o.order_items ?? []),
    };
  }

  // Close billing receipt: mark as delivered + remove from list
  async function closeBillingReceipt() {
    if (billingOrders.length > 0) {
      const ids = billingOrders.map((o) => o.id);
      const activeIds = billingOrders
        .filter((o) => !["delivered", "cancelled"].includes(o.status))
        .map((o) => o.id);
      if (activeIds.length > 0) {
        await supabase
          .from("orders")
          .update({ status: "delivered" })
          .in("id", activeIds);
      }
      setQrOrders((prev) => prev.filter((o) => !ids.includes(o.id)));
    }
    setBillingOrders([]);
    setBillingReceipt(null);
  }

  // ── Loading / error ──────────────────────────────────────────
  if (loadingProducts) {
    return (
      <div className="flex h-screen items-center justify-center bg-muted">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (errorProducts) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-muted gap-4">
        <AlertCircle className="h-10 w-10 text-destructive" />
        <p className="font-semibold">No se pudo cargar el menú</p>
        <Button onClick={() => window.location.reload()}>Reintentar</Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen bg-muted">
      {/* Modifier picker */}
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

      {/* Receipt overlay */}
      {receiptOrder && (
        <Receipt
          order={receiptOrder}
          paymentMethod={receiptPay?.method ?? (receiptOrder.payment_method as PaymentMethod)}
          amountPaid={receiptPay?.amountPaid}
          onClose={() => { setReceiptOrder(null); setReceiptPay(null); }}
        />
      )}

      {/* Manager PIN before marking a product as out of stock (86) */}
      {pinTarget86 && (
        <ManagerPinDialog
          action={`marcar "${pinTarget86.name}" como agotado`}
          onSuccess={() => {
            const p = pinTarget86;
            setPinTarget86(null);
            if (p) markUnavailable(p);
          }}
          onClose={() => setPinTarget86(null)}
        />
      )}

      {/* Billing modal for QR orders */}
      {billingOrders.length > 0 && !billingReceipt && (
        <BillingModal
          order={mergeOrders(billingOrders)}
          onClose={() => setBillingOrders([])}
          onPrint={async (method, amount, ncfData) => {
            let ncf: string | null = null;
            if (ncfData && tenantId) {
              try {
                const { data, error } = await supabase.rpc("assign_ncf", {
                  p_restaurant_id: tenantId,
                  p_tipo: ncfData.ncfType,
                });
                if (error) throw error;
                ncf = data;
              } catch {
                toast.warning("Sin secuencia NCF disponible");
              }
            }
            const ncfNeedsCustomer = ncfData && (ncfData.ncfType === "B01" || ncfData.ncfType === "B14" || ncfData.ncfType === "B15");
            const ncfUpdate = {
              shift_id: currentShiftId,
              payment_method: method,
              ncf,
              ncf_type: ncfData?.ncfType || "B02",
              ncf_issued_at: ncf ? new Date().toISOString() : null,
              customer_rnc: ncfNeedsCustomer ? ncfData.customerRnc || null : null,
              customer_razon_social: ncfNeedsCustomer ? ncfData.customerRazonSocial || null : null,
              customer_doc_type: ncfNeedsCustomer ? ncfData.customerDocType : null,
            };
            const ids = billingOrders.map((o) => o.id);
            await supabase.from("orders").update(ncfUpdate).in("id", ids);
            setBillingOrders((prev) => prev.map((o) => ({ ...o, ...ncfUpdate })));
            setBillingReceipt({ paymentMethod: method, amountPaid: amount });
          }}
        />
      )}

      {/* Factura — rendered at POS root so it's always on top */}
      {billingOrders.length > 0 && billingReceipt && (
        <Receipt
          order={mergeOrders(billingOrders)}
          paymentMethod={billingReceipt.paymentMethod}
          amountPaid={billingReceipt.amountPaid}
          onClose={closeBillingReceipt}
        />
      )}

      {/* ── Header ── */}
      <header className="bg-card/95 backdrop-blur border-b px-4 py-2.5 flex items-center gap-3 shrink-0">

        {/* Tab switcher */}
        <div className="flex items-center gap-1 bg-muted rounded-lg p-1">
          <button
            onClick={() => setActiveTab("sell")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-all ${
              activeTab === "sell"
                ? "bg-card shadow-sm text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <ShoppingBag className="h-4 w-4" /> Vender
          </button>
          <button
            onClick={() => setActiveTab("orders")}
            className={`relative flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-md text-sm font-medium transition-all ${
              activeTab === "orders"
                ? "bg-card shadow-sm text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <QrCode className="h-4 w-4" /> Órdenes QR
            {pendingCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 h-4 w-4 bg-primary text-primary-foreground text-[11px] font-bold rounded-full flex items-center justify-center">
                {pendingCount}
              </span>
            )}
          </button>
        </div>

        {activeTab === "sell" && (
          <>
            <h1 className="hidden 2xl:flex items-center gap-1.5 whitespace-nowrap font-display text-lg font-medium text-foreground">
              <ShoppingBag className="h-5 w-5 text-primary" /> Punto de venta
            </h1>
            {!isOnline && (
              <span className="flex items-center gap-1.5 bg-warning/10 text-warning border border-warning/30 px-2.5 py-1 rounded-lg text-xs font-medium">
                <WifiOff className="h-3.5 w-3.5" /> Sin conexión
              </span>
            )}
            {pendingSync > 0 && (
              <span className="flex items-center gap-1.5 bg-info/10 text-info border border-info/30 px-2.5 py-1 rounded-lg text-xs font-medium">
                <CloudUpload className="h-3.5 w-3.5" /> {pendingSync} por enviar
              </span>
            )}
            <LowStockAlert />
            <div className="flex-1" />
            <div className="relative w-56">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                ref={searchRef}
                placeholder="Buscar producto…"
                className="pl-9 pr-10"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                title="Atajo: /  ·  Enter agrega el primer resultado"
              />
              <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border bg-muted px-1.5 text-[11px] text-muted-foreground">/</kbd>
            </div>
          </>
        )}

        {activeTab === "orders" && (
          <>
            <h1 className="text-lg font-bold text-foreground">Órdenes del día — QR</h1>
            <div className="flex-1" />
            <Button variant="outline" size="sm" onClick={loadQROrders}>
              Actualizar
            </Button>
          </>
        )}
        {cashier && (
          <div className="flex items-center gap-1 rounded-lg border bg-muted/40 pl-3">
            <span className="hidden text-xs text-muted-foreground xl:inline">Caja de</span>
            <span className="max-w-[12rem] truncate whitespace-nowrap text-sm font-semibold">{cashier.name}</span>
            <button
              type="button"
              onClick={() => selectCashier(null)}
              className="flex h-8 items-center gap-1.5 rounded-r-lg border-l px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              title="Bloquear la caja o cambiar de cajero (pide código)"
            >
              <Lock className="h-3.5 w-3.5" /> <span className="hidden lg:inline">Cambiar</span>
            </button>
          </div>
        )}
        {currentShift && (
          <button
            type="button"
            onClick={() => setCashOpen(true)}
            className="flex h-9 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors hover:border-primary hover:text-primary"
            title="Entradas/salidas de efectivo y corte de caja"
          >
            <Wallet className="h-4 w-4" />
            <span className="hidden md:inline">Caja</span>
          </button>
        )}
        <OpsNav className="ml-1 border-l pl-2" />
      </header>

      {/* ══════════════════════════════════════
          TAB: VENDER
      ══════════════════════════════════════ */}
      {activeTab === "sell" && cashierReady && !cashier && tenantId && (
        <div className="flex flex-1 items-center justify-center bg-muted/30 p-6">
          <CashierLock tenantId={tenantId} sessionUser={sessionUser} onUnlock={selectCashier} />
        </div>
      )}

      {activeTab === "sell" && cashier && shiftChecked && !currentShift && tenantId && (
        <div className="flex flex-1 items-center justify-center bg-muted/30 p-6">
          <OpenShiftCard tenantId={tenantId} cashier={cashier} onOpened={(s) => setCurrentShift(s)} />
        </div>
      )}

      {currentShift && tenantId && (
        <CashDialog
          shift={currentShift}
          tenantId={tenantId}
          open={cashOpen}
          onOpenChange={(v) => {
            setCashOpen(v);
            // Tras el corte (y de imprimirlo), el POS vuelve a pedir abrir turno
            if (!v && shiftJustClosed) { setShiftJustClosed(false); setCurrentShift(null); }
          }}
          onClosed={() => setShiftJustClosed(true)}
          actor={cashier}
        />
      )}

      {activeTab === "sell" && currentShift && (
        <div className="flex flex-1 overflow-hidden">
          {/* Left: products */}
          <div className="flex-1 flex flex-col overflow-hidden">
            {/* Category pills */}
            <div className="bg-card border-b px-4 py-2 flex items-center gap-2 shrink-0">
              <div className="flex flex-1 gap-2 overflow-x-auto no-scrollbar">
                {[
                  { id: TOP_CATEGORY, name: "Más vendidos", icon: true },
                  { id: null, name: "Todos", icon: false },
                  ...categories.map((c) => ({ id: c.id as string | null, name: c.name, icon: false })),
                ].map((cat) => {
                  const active = !search && activeCategory === cat.id;
                  return (
                    <button
                      key={cat.id ?? "all"}
                      type="button"
                      onClick={() => { setSearch(""); setActiveCategory(cat.id); }}
                      className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                      }`}
                    >
                      {cat.icon && <Star className="h-3.5 w-3.5" fill="currentColor" />}
                      {cat.name}
                    </button>
                  );
                })}
              </div>
              <div className="flex shrink-0 items-center rounded-lg border bg-background p-0.5" role="group" aria-label="Vista del catálogo">
                <button
                  type="button"
                  onClick={() => writeView("grid")}
                  aria-pressed={viewMode === "grid"}
                  title="Vista con fotos"
                  className={`flex h-7 w-7 items-center justify-center rounded-md ${viewMode === "grid" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                >
                  <LayoutGrid className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => writeView("list")}
                  aria-pressed={viewMode === "list"}
                  title="Vista compacta en lista"
                  className={`flex h-7 w-7 items-center justify-center rounded-md ${viewMode === "list" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                >
                  <List className="h-4 w-4" />
                </button>
              </div>
            </div>

            <ScrollArea className="flex-1 p-4">
              {search && (
                <p className="mb-3 text-xs text-muted-foreground">
                  {filtered.length} resultado{filtered.length === 1 ? "" : "s"} para &quot;{search}&quot; · <kbd className="rounded border bg-muted px-1">Enter</kbd> agrega el primero
                </p>
              )}
              {!search && activeCategory === TOP_CATEGORY && topIds.length === 0 && filtered.length > 0 && (
                <p className="mb-3 text-xs text-muted-foreground">Aún no hay ventas: se muestran los productos destacados.</p>
              )}
              {viewMode === "list" ? (
                <ul className="overflow-hidden rounded-xl border bg-card divide-y">
                  {filtered.map((p) => {
                    const inCart = items.find((i) => i.product.id === p.id);
                    const hasMods = !!modGroups[p.id]?.length;
                    return (
                      <li key={p.id}>
                        <button
                          type="button"
                          onClick={() => handleAddProduct(p)}
                          className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-muted/60 ${inCart ? "bg-primary/5" : ""}`}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{p.name}</span>
                            {hasMods && <span className="text-[11px] text-info">con opciones</span>}
                          </span>
                          {inCart && (
                            <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-bold text-primary-foreground">
                              {inCart.quantity}
                            </span>
                          )}
                          <span className="w-20 text-right text-sm font-semibold tabular-nums text-primary">${p.price.toFixed(2)}</span>
                          <Plus className="h-4 w-4 text-muted-foreground" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
                {filtered.map((p) => {
                  const inCart = items.find((i) => i.product.id === p.id);
                  const hasMods = !!modGroups[p.id]?.length;
                  const initial = p.name.trim().charAt(0).toUpperCase();
                  return (
                    <Card
                      key={p.id}
                      className={`group cursor-pointer overflow-hidden transition-all duration-200 relative p-0 hover:shadow-lg hover:-translate-y-0.5 ${
                        inCart ? "ring-2 ring-primary shadow-md" : ""
                      }`}
                      onClick={() => handleAddProduct(p)}
                    >
                      {/* Square image / fallback */}
                      <div className="relative aspect-square w-full bg-muted overflow-hidden">
                        {p.image_url ? (
                          <Image
                            src={p.image_url}
                            alt={p.name}
                            fill
                            sizes="(max-width: 768px) 50vw, (max-width: 1280px) 25vw, 200px"
                            className="object-cover object-center transition-transform duration-300 group-hover:scale-105"
                          />
                        ) : (
                          <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-primary to-primary/70 text-primary-foreground">
                            <span className="text-5xl font-bold opacity-80">{initial}</span>
                          </div>
                        )}

                        {/* Top-left: 86 (out of stock) */}
                        <button
                          type="button"
                          title="Marcar agotado (86)"
                          className="absolute top-1.5 left-1.5 z-10 h-6 w-6 rounded-full bg-card/80 hover:bg-destructive hover:text-white text-muted-foreground text-[11px] font-bold flex items-center justify-center backdrop-blur-sm transition-colors shadow-sm"
                          onClick={(e) => { e.stopPropagation(); setPinTarget86(p); }}
                        >
                          86
                        </button>

                        {/* Top-right: modifier indicator */}
                        {hasMods && (
                          <span className="absolute top-1.5 right-1.5 z-10 text-[11px] bg-info/90 text-white px-1.5 py-0.5 rounded-full font-medium backdrop-blur-sm shadow-sm">
                            opciones
                          </span>
                        )}

                        {/* Bottom-right: in-cart quantity badge (large, prominent) */}
                        {inCart && (
                          <div className="absolute bottom-1.5 right-1.5 z-10 h-7 min-w-7 px-2 rounded-full bg-primary text-primary-foreground text-xs font-bold flex items-center justify-center shadow-lg ring-2 ring-white">
                            {inCart.quantity}
                          </div>
                        )}
                      </div>

                      {/* Name + price */}
                      <div className="p-2.5">
                        <p className="font-medium text-sm leading-tight line-clamp-2 min-h-[2.5em]">{p.name}</p>
                        <p className="text-primary font-bold text-base mt-1">
                          ${p.price.toFixed(2)}
                        </p>
                      </div>
                    </Card>
                  );
                })}
              </div>
              )}
              {filtered.length === 0 && (
                <p className="text-center text-muted-foreground py-12">
                  No se encontraron productos
                </p>
              )}
            </ScrollArea>
          </div>

          {/* Right: cart */}
          <div className="w-[380px] xl:w-[420px] bg-card border-l flex flex-col overflow-hidden">
            {/* ── Encabezado de la orden ── */}
            <div className="px-4 py-3 border-b shrink-0 flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <ReceiptText className="h-[18px] w-[18px]" />
              </span>
              <div className="flex-1 leading-tight">
                <h2 className="font-display text-xl font-medium tracking-tight">{step === "pay" ? "Cobro" : "Orden"}</h2>
                <p className="text-xs text-muted-foreground">
                  {orderCount === 0 ? "Vacía" : `${orderCount} ${orderCount === 1 ? "producto" : "productos"}`}
                  {items.length > 0 && <> · <span className={step === "order" ? "font-medium text-foreground" : ""}>1 Revisar</span> → <span className={step === "pay" ? "font-medium text-foreground" : ""}>2 Cobrar</span></>}
                </p>
              </div>
              {step === "pay" && (
                <button
                  type="button"
                  onClick={() => setCheckoutStep("order")}
                  className="text-xs font-medium text-primary hover:underline px-2 py-1"
                >
                  ← Editar orden
                </button>
              )}
              {step === "order" && items.length > 0 && (
                <button
                  type="button"
                  onClick={() => { if (confirm("¿Vaciar la orden?")) clearCart(); }}
                  className="text-xs text-muted-foreground hover:text-destructive transition-colors px-2 py-1 rounded-md hover:bg-destructive/10"
                >
                  Vaciar
                </button>
              )}
            </div>

            {/* ── Resumen compacto (paso Cobro) ── */}
            {step === "pay" && (
              <div className="max-h-40 shrink-0 overflow-y-auto border-b bg-muted/20 px-4 py-2">
                {items.map((item) => (
                  <div key={lineKeyOf(item.product.id, item.modifiers)} className="flex gap-2 py-0.5 text-xs">
                    <span className="w-6 shrink-0 font-semibold tabular-nums">{item.quantity}×</span>
                    <span className="min-w-0 flex-1 truncate">
                      {item.product.name}
                      {(item.modifiers ?? []).length > 0 && <span className="text-muted-foreground"> · {item.modifiers!.map((m) => m.modifier_name).join(", ")}</span>}
                    </span>
                    <span className="tabular-nums">${(lineUnitPrice(item) * item.quantity).toFixed(2)}</span>
                  </div>
                ))}
              </div>
            )}

            {/* ── Productos (paso Orden: ocupa todo el alto) ── */}
            {step === "order" && (
            <ScrollArea className="flex-1 min-h-0">
              {items.length === 0 ? (
                <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
                  <span className="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
                    <Plus className="h-5 w-5" />
                  </span>
                  <p className="text-sm font-medium">Toca un producto para agregarlo</p>
                  <p className="text-xs text-muted-foreground">Aparecerá aquí con su cantidad y precio.</p>
                </div>
              ) : (
                <ul className="divide-y">
                  {items.map((item) => {
                    const key = lineKeyOf(item.product.id, item.modifiers);
                    return (
                      <li key={key} className="flex items-start gap-3 px-4 py-3">
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium leading-snug">{item.product.name}</p>
                          <p className="text-xs text-muted-foreground tabular-nums">
                            ${Number(item.product.price).toFixed(2)} base
                          </p>
                          {(item.modifiers ?? []).length > 0 && (
                            <ul className="mt-1 space-y-0.5 border-l-2 border-primary/25 pl-2">
                              {item.modifiers!.map((m) => (
                                <li key={m.modifier_id} className="flex justify-between gap-2 text-xs text-muted-foreground">
                                  <span className="truncate">+ {m.modifier_name}</span>
                                  {Number(m.price) > 0 && <span className="shrink-0 tabular-nums">+${Number(m.price).toFixed(2)}</span>}
                                </li>
                              ))}
                            </ul>
                          )}
                          {item.notes && (
                            <p className="mt-1 rounded bg-warning/10 px-1.5 py-0.5 text-[11px] text-warning-foreground dark:text-warning">📝 {item.notes}</p>
                          )}
                          {item.quantity > 1 && (
                            <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                              {item.quantity} × ${lineUnitPrice(item).toFixed(2)}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center rounded-lg border bg-background">
                          <button
                            type="button"
                            aria-label="Quitar uno"
                            className="flex h-8 w-8 items-center justify-center text-muted-foreground hover:text-foreground"
                            onClick={() => updateQuantity(key, item.quantity - 1)}
                          >
                            {item.quantity === 1 ? <Trash2 className="h-3.5 w-3.5 text-destructive" /> : <Minus className="h-3.5 w-3.5" />}
                          </button>
                          <span className="w-7 text-center text-sm font-semibold tabular-nums">{item.quantity}</span>
                          <button
                            type="button"
                            aria-label="Agregar uno"
                            className="flex h-8 w-8 items-center justify-center text-muted-foreground hover:text-foreground"
                            onClick={() => addItem(item.product, item.modifiers)}
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <span className="w-20 pt-1.5 text-right text-sm font-semibold tabular-nums">
                          ${(lineUnitPrice(item) * item.quantity).toFixed(2)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </ScrollArea>
            )}

            {/* ── Detalles del cobro (paso Cobro) ── */}
            {step === "pay" && (
            <div className="flex-1 flex flex-col min-h-0 bg-muted/30">
              <div className="overflow-y-auto px-4 py-3 space-y-3">
                {/* Tipo de pedido */}
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
                  {([
                    { v: "dine_in", label: "Aquí", emoji: "🍽️" },
                    { v: "takeout", label: "Para llevar", emoji: "🥡" },
                    { v: "delivery", label: "Delivery", emoji: "🛵" },
                  ] as const).map((opt) => (
                    <button
                      key={opt.v}
                      type="button"
                      onClick={() => setOrderType(opt.v)}
                      className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-all ${
                        orderType === opt.v ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <span>{opt.emoji}</span> {opt.label}
                    </button>
                  ))}
                </div>

                {/* Cliente */}
                <PosSection
                  title="Cliente y mesa"
                  summary={[customerName, customerTable && `Mesa ${customerTable}`, customerPhone].filter(Boolean).join(" · ") || "Opcional"}
                >
                  <div className="grid grid-cols-2 gap-2">
                    <Input placeholder="Nombre" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
                    <Input placeholder="Mesa" value={customerTable} onChange={(e) => setCustomerTable(e.target.value)} />
                  </div>
                  <Input
                    placeholder="Teléfono (para puntos y clientes frecuentes)"
                    inputMode="tel"
                    value={customerPhone}
                    onChange={(e) => {
                      setCustomerPhone(e.target.value);
                      lookupCustomer(e.target.value);
                    }}
                  />
                  {customerLookup && (
                    <div className="flex items-center justify-between text-xs bg-primary/10 border border-primary/20 rounded-lg px-2.5 py-1.5">
                      <span className="text-primary font-medium">🌟 {customerLookup.name || "Cliente frecuente"}</span>
                      <span className="text-primary/80 tabular-nums">
                        {customerLookup.total_orders} órdenes
                        {loyaltyCfg.enabled && ` · ${customerLookup.loyalty_points} pts`}
                      </span>
                    </div>
                  )}
                  <Textarea placeholder="Notas para cocina…" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
                </PosSection>

                {/* Pago */}
                <div className="rounded-xl border bg-card p-3 space-y-2.5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Pago</p>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(
                      [
                        { value: "cash", label: "Efectivo", emoji: "💵" },
                        { value: "card", label: "Tarjeta", emoji: "💳" },
                        { value: "transfer", label: "Transfer.", emoji: "📱" },
                        { value: "mixed", label: "Mixto", emoji: "🔀" },
                      ] as { value: PaymentMethod; label: string; emoji: string }[]
                    ).map((pm) => (
                      <button
                        key={pm.value}
                        type="button"
                        onClick={() => selectPaymentMethod(pm.value)}
                        className={`flex flex-col items-center gap-0.5 rounded-lg border py-2 text-xs font-medium transition-all ${
                          paymentMethod === pm.value
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                        }`}
                      >
                        <span className="text-base leading-none">{pm.emoji}</span>
                        {pm.label}
                      </button>
                    ))}
                  </div>
                  {paymentMethod === "mixed" && (
                    <div className="space-y-2">
                      {isSplitBill ? (
                        <>
                          <p className="text-xs text-muted-foreground">Cada cobro queda guardado con su método de pago.</p>
                          {peoplePayments.map((payment, index) => (
                            <div key={payment.person} className="flex items-center gap-2 rounded-lg border bg-muted/30 px-2.5 py-2">
                              <span className="w-16 text-xs font-semibold">Persona {payment.person}</span>
                              <select
                                aria-label={`Método de pago de la persona ${payment.person}`}
                                value={payment.method}
                                onChange={(event) => setPersonMethods((current) => current.map((method, i) => i === index ? event.target.value as PaymentTender : method))}
                                className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs"
                              >
                                <option value="cash">💵 Efectivo</option>
                                <option value="card">💳 Tarjeta</option>
                                <option value="transfer">📱 Transferencia</option>
                              </select>
                              <span className="w-16 text-right text-sm font-bold tabular-nums">${payment.amount.toFixed(2)}</span>
                            </div>
                          ))}
                          <div className="flex items-center justify-between rounded-lg bg-success/10 px-3 py-2 text-success">
                            <span className="text-sm font-medium">{splitPeople} cobros registrados</span>
                            <span className="text-sm font-bold tabular-nums">${orderTotal.toFixed(2)}</span>
                          </div>
                        </>
                      ) : (
                        <>
                          {([
                            { k: "cash", label: "💵 Efectivo" },
                            { k: "card", label: "💳 Tarjeta" },
                            { k: "transfer", label: "📱 Transferencia" },
                          ] as const).map((method) => (
                            <div key={method.k} className="flex items-center gap-2">
                              <span className="w-32 shrink-0 text-xs font-medium">{method.label}</span>
                              <Input type="number" inputMode="decimal" min={0} step="0.01" placeholder="0.00" value={splitAmounts[method.k]} onChange={(event) => setSplitAmounts((current) => ({ ...current, [method.k]: event.target.value }))} className="h-8 text-sm" />
                              <button type="button" title="Completar el resto con este método" disabled={splitRemaining <= 0} onClick={() => setSplitAmounts((current) => ({ ...current, [method.k]: (money(current[method.k]) + Math.max(0, splitRemaining)).toFixed(2) }))} className="shrink-0 rounded-md border bg-background px-2 py-1 text-[11px] font-medium text-muted-foreground hover:border-primary hover:text-primary disabled:opacity-40">Resto</button>
                            </div>
                          ))}
                          {splitRemaining > 0.009 ? (
                            <p className="flex justify-between rounded-lg bg-warning/15 px-3 py-1.5 text-xs font-medium text-warning-foreground dark:text-warning"><span>Falta por cubrir</span><span className="tabular-nums">${splitRemaining.toFixed(2)}</span></p>
                          ) : splitOverpaidNonCash ? (
                            <p className="rounded-lg bg-destructive/10 px-3 py-1.5 text-xs font-medium text-destructive">El cambio solo puede salir del efectivo.</p>
                          ) : (
                            <div className="flex items-center justify-between rounded-lg bg-success/10 px-3 py-2 text-success"><span className="text-sm font-medium">{splitChange > 0 ? "Cambio" : "Pago completo"}</span><span className="text-lg font-bold tabular-nums">{splitChange > 0 ? `$${splitChange.toFixed(2)}` : "✓"}</span></div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                  {orderTotal > 0 && (
                    <div className="flex items-center gap-2 border-t pt-2.5 text-xs">
                      <Users className="h-3.5 w-3.5 text-muted-foreground" />
                      <span className="text-muted-foreground">Dividir cuenta</span>
                      <div className="ml-auto flex items-center rounded-md border bg-background">
                        <button type="button" aria-label="Menos personas" className="h-7 w-7 text-muted-foreground hover:text-foreground disabled:opacity-40" disabled={splitPeople <= 1} onClick={() => setSplitCount(splitPeople - 1)}>−</button>
                        <span className="w-6 text-center font-semibold tabular-nums">{splitPeople}</span>
                        <button type="button" aria-label="Más personas" className="h-7 w-7 text-muted-foreground hover:text-foreground disabled:opacity-40" disabled={splitPeople >= 20} onClick={() => setSplitCount(splitPeople + 1)}>+</button>
                      </div>
                      {splitPeople > 1 && (
                        <span className="font-semibold tabular-nums text-foreground">${(orderTotal / splitPeople).toFixed(2)} c/u</span>
                      )}
                    </div>
                  )}
                  {paymentMethod === "cash" && (
                    <div className="space-y-2">
                      <Input
                        type="number"
                        inputMode="decimal"
                        placeholder="¿Con cuánto paga?  (F4 = exacto)"
                        value={amountPaid}
                        onChange={(e) => setAmountPaid(e.target.value)}
                        step="0.01"
                        min={0}
                      />
                      {orderTotal > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            { label: "Exacto", value: orderTotal },
                            ...[100, 200, 500, 1000, 2000]
                              .map((step) => Math.ceil(orderTotal / step) * step)
                              .filter((v, i, arr) => v > orderTotal && arr.indexOf(v) === i)
                              .slice(0, 3)
                              .map((v) => ({ label: `$${v}`, value: v })),
                          ].map((q) => (
                            <button
                              key={q.label}
                              type="button"
                              onClick={() => setAmountPaid(q.value.toFixed(2))}
                              className="rounded-md border bg-background px-2.5 py-1 text-xs font-medium tabular-nums hover:border-primary hover:text-primary transition-colors"
                            >
                              {q.label}
                            </button>
                          ))}
                        </div>
                      )}
                      {paid > 0 && paid >= orderTotal && (
                        <div className="flex items-center justify-between rounded-lg bg-success/10 px-3 py-2 text-success">
                          <span className="text-sm font-medium">Cambio</span>
                          <span className="text-lg font-bold tabular-nums">${(paid - orderTotal).toFixed(2)}</span>
                        </div>
                      )}
                      {paid > 0 && paid < orderTotal && (
                        <p className="text-xs font-medium text-destructive">Faltan ${(orderTotal - paid).toFixed(2)}</p>
                      )}
                    </div>
                  )}
                </div>

                {/* Comprobante fiscal */}
                <PosSection title="Comprobante NCF" summary={ncfType === "B02" ? "B02 · Consumidor final" : ncfType}>
                  <select
                    value={ncfType}
                    onChange={(e) => setNcfType(e.target.value as NCFType)}
                    className="w-full h-9 rounded-lg border border-input bg-background px-3 text-sm"
                  >
                    <option value="B02">B02 — Consumidor Final</option>
                    <option value="B01">B01 — Crédito Fiscal</option>
                    <option value="B14">B14 — Régimen Especial</option>
                    <option value="B15">B15 — Gubernamental</option>
                  </select>
                  {(ncfType === "B01" || ncfType === "B14" || ncfType === "B15") && (
                    <div className="space-y-1.5 rounded-lg border border-info/30 bg-info/10 p-2.5">
                      <div className="flex gap-1.5">
                        <select
                          value={ncfCustomerDocType}
                          onChange={(e) => setNcfCustomerDocType(e.target.value as DocType)}
                          className="h-8 w-24 shrink-0 rounded border border-input bg-background px-1.5 text-xs"
                        >
                          <option value="rnc">RNC</option>
                          <option value="cedula">Cédula</option>
                          <option value="passport">Pasaporte</option>
                        </select>
                        <Input
                          placeholder={ncfCustomerDocType === "rnc" ? "RNC" : ncfCustomerDocType === "cedula" ? "Cédula" : "Pasaporte"}
                          value={ncfCustomerRnc}
                          onChange={(e) => setNcfCustomerRnc(e.target.value.replace(/[^0-9A-Za-z-]/g, ""))}
                          className="h-8 text-xs"
                          maxLength={ncfCustomerDocType === "passport" ? 20 : 11}
                        />
                      </div>
                      <Input
                        placeholder="Razón social"
                        value={ncfCustomerRazonSocial}
                        onChange={(e) => setNcfCustomerRazonSocial(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                  )}
                </PosSection>

                {/* Descuento y propina */}
                <PosSection
                  title="Descuento y propina"
                  summary={[discPct > 0 && `−${discPct}%`, tip > 0 && `+$${tip.toFixed(2)} propina`].filter(Boolean).join(" · ") || "Ninguno"}
                >
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-xs text-muted-foreground">Descuento %</span>
                      <Input type="number" inputMode="decimal" placeholder="0" min={0} max={100} value={discountPercent} onChange={(e) => setDiscountPercent(e.target.value)} />
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs text-muted-foreground">Propina $</span>
                      <Input type="number" inputMode="decimal" placeholder="0.00" min={0} step="0.01" value={tipAmount} onChange={(e) => setTipAmount(e.target.value)} />
                    </label>
                  </div>
                </PosSection>
              </div>
            </div>
            )}

            {/* ── Total y cobro (siempre visible) ── */}
            <div className="shrink-0 border-t bg-card px-4 pb-4 pt-3 space-y-2.5">
              <div className="space-y-1 text-sm tabular-nums">
                <div className="flex justify-between text-muted-foreground">
                  <span>Subtotal</span>
                  <span>${subtotal.toFixed(2)}</span>
                </div>
                {discountAmount > 0 && (
                  <div className="flex justify-between text-success">
                    <span>Descuento ({discPct}%)</span>
                    <span>−${discountAmount.toFixed(2)}</span>
                  </div>
                )}
                {taxOnTop > 0 && (
                  <div className="flex justify-between text-muted-foreground">
                    <span>ITBIS ({Number(taxCfg.rate)}%)</span>
                    <span>+${taxOnTop.toFixed(2)}</span>
                  </div>
                )}
                {tip > 0 && (
                  <div className="flex justify-between text-muted-foreground">
                    <span>Propina</span>
                    <span>+${tip.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex items-baseline justify-between pt-1">
                  <span className="font-medium">Total</span>
                  <span className="font-display text-3xl font-semibold text-foreground">${orderTotal.toFixed(2)}</span>
                </div>
              </div>

              {step === "order" ? (
                <Button
                  className="h-12 w-full text-base font-semibold"
                  disabled={items.length === 0}
                  onClick={() => setCheckoutStep("pay")}
                >
                  {items.length === 0 ? "Agrega productos" : `Ir a cobrar · $${orderTotal.toFixed(2)}`}
                </Button>
              ) : (
                <Button
                  className="h-12 w-full text-base font-semibold"
                  disabled={items.length === 0 || sending}
                  onClick={submitOrder}
                >
                  {sending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                  {sending ? "Creando orden…" : `Confirmar cobro $${orderTotal.toFixed(2)}`}
                </Button>
              )}
              <p className="text-center text-[11px] text-muted-foreground">
                Atajos: <kbd className="rounded border bg-muted px-1">/</kbd> buscar ·{" "}
                <kbd className="rounded border bg-muted px-1">F4</kbd> exacto ·{" "}
                <kbd className="rounded border bg-muted px-1">Ctrl</kbd>+<kbd className="rounded border bg-muted px-1">Enter</kbd> cobrar
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════
          TAB: ÓRDENES QR
      ══════════════════════════════════════ */}
      {activeTab === "orders" && (
        <div className="flex-1 overflow-hidden flex flex-col">
          {/* Filter bar */}
          <div className="bg-card border-b px-4 py-2 flex gap-2 overflow-x-auto shrink-0">
            {QR_FILTER_OPTS.map((f) => {
              const count =
                f.value === "all"
                  ? qrOrders.length
                  : qrOrders.filter((o) => o.status === f.value).length;
              return (
                <Button
                  key={f.value}
                  variant={qrFilter === f.value ? "default" : "outline"}
                  size="sm"
                  className={`shrink-0 ${
                    qrFilter === f.value ? "bg-primary hover:bg-primary/90" : ""
                  }`}
                  onClick={() => setQrFilter(f.value)}
                >
                  {f.label}
                  <span className="ml-1.5 text-xs opacity-70">({count})</span>
                </Button>
              );
            })}
          </div>

          {qrLoading ? (
            <div className="flex-1 flex items-center justify-center">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
            </div>
          ) : filteredQR.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 text-muted-foreground">
              <QrCode className="h-12 w-12 opacity-30" />
              <p className="font-medium">No hay órdenes QR{qrFilter !== "all" ? " con este estado" : " hoy"}</p>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto">
              <div className="p-4 space-y-6">
                {tableGroups.map((group) => {
                  const groupTotal = group.orders.reduce(
                    (s, o) => s + Number(o.total),
                    0
                  );
                  const isMulti = group.orders.length > 1;
                  return (
                    <div key={group.key}>
                      {/* Table group header */}
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <h3 className="font-bold text-base">{group.label}</h3>
                          {isMulti && (
                            <Badge variant="outline" className="text-xs">
                              {group.orders.length} cuentas
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {isMulti && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="border-primary/40 text-primary hover:bg-primary/10 gap-1.5 text-xs"
                              onClick={() => setBillingOrders(group.orders)}
                            >
                              <ReceiptText className="h-3.5 w-3.5" />
                              Cobrar Mesa — ${groupTotal.toFixed(2)}
                            </Button>
                          )}
                        </div>
                      </div>

                      {/* Order cards */}
                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                        {group.orders.map((order) => {
                          const st = QR_STATUS[order.status] ?? QR_STATUS.pending;
                          const StatusIcon = st.icon;
                          return (
                            <Card key={order.id} className="overflow-hidden">
                              <CardContent className="p-0">
                                {/* Card header */}
                                <div className="flex items-center justify-between px-4 pt-3 pb-1">
                                  <span className="text-xl font-extrabold">
                                    #{order.order_number}
                                  </span>
                                  <Badge
                                    className={`${st.color} flex items-center gap-1 border-0 text-xs`}
                                  >
                                    <StatusIcon className="h-3 w-3" />
                                    {st.label}
                                  </Badge>
                                </div>

                                {/* Customer + time */}
                                <div className="flex items-center gap-2 px-4 pb-2 text-xs text-muted-foreground">
                                  {order.customer_name && (
                                    <span>{order.customer_name}</span>
                                  )}
                                  <span>
                                    {new Date(order.created_at).toLocaleTimeString(
                                      "es",
                                      { hour: "2-digit", minute: "2-digit" }
                                    )}
                                  </span>
                                </div>

                                <Separator />

                                {/* Items */}
                                <div className="px-4 py-2 space-y-1">
                                  {order.order_items?.map((item) => (
                                    <div
                                      key={item.id}
                                      className="flex justify-between text-sm"
                                    >
                                      <span>
                                        <span className="font-semibold text-primary">
                                          {item.quantity}x
                                        </span>{" "}
                                        {item.product_name}
                                      </span>
                                      <span className="tabular-nums">
                                        ${Number(item.subtotal).toFixed(2)}
                                      </span>
                                    </div>
                                  ))}
                                  {order.notes && (
                                    <p className="text-xs text-warning bg-warning/10 p-1.5 rounded mt-1 italic">
                                      📝 {order.notes}
                                    </p>
                                  )}
                                </div>

                                <Separator />

                                {/* Footer */}
                                <div className="flex items-center justify-between px-4 py-2">
                                  <span className="font-bold text-primary">
                                    ${Number(order.total).toFixed(2)}
                                  </span>
                                  <Button
                                    size="sm"
                                    className="bg-primary hover:bg-primary/90 text-white gap-1.5"
                                    onClick={() => setBillingOrders([order])}
                                  >
                                    <ReceiptText className="h-4 w-4" />
                                    Factura
                                  </Button>
                                </div>
                              </CardContent>
                            </Card>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}


/** Sección plegable del panel de cobro: muestra un resumen cuando está cerrada. */
function PosSection({ title, summary, children }: { title: string; summary: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-xl border bg-card">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 select-none [&::-webkit-details-marker]:hidden">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</span>
        <span className="ml-auto max-w-[55%] truncate text-xs text-foreground/80">{summary}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-2 border-t px-3 pb-3 pt-2.5">{children}</div>
    </details>
  );
}
