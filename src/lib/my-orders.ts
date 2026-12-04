"use client";

// "Mis pedidos" del menú QR: el teléfono del cliente recuerda sus pedidos
// recientes (para verlos y repetirlos) y sus datos (nombre, teléfono, mesa)
// para no escribirlos en cada ronda. Todo vive solo en ese teléfono.
import type { SelectedModifier } from "@/lib/types";

export type MyOrderLine = {
  id: string;
  kind: "product" | "combo";
  name: string;
  quantity: number;
  modifiers: SelectedModifier[];
  notes: string;
};

export type MyOrder = {
  id: string;
  order_number: number;
  total: number;
  created_at: string;
  table: string | null;
  lines: MyOrderLine[];
};

export type MyCustomer = {
  name: string;
  phone: string;
  table: string;
  /** Código del QR de la mesa y cuándo se escaneó (vale unas horas) */
  token?: string;
  token_at?: number;
};

const MAX_ORDERS = 10;
const MAX_AGE_MS = 7 * 86_400_000;
const ordersKey = (rid: string) => `aurafood-my-orders:${rid}`;
const customerKey = (rid: string) => `aurafood-customer:${rid}`;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* sin storage */ }
}

export function getMyOrders(restaurantId: string): MyOrder[] {
  const list = read<MyOrder[]>(ordersKey(restaurantId), []);
  const fresh = Array.isArray(list)
    ? list.filter((o) => o?.id && Date.now() - new Date(o.created_at).getTime() < MAX_AGE_MS)
    : [];
  return fresh.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function saveMyOrder(restaurantId: string, order: MyOrder) {
  const list = getMyOrders(restaurantId).filter((o) => o.id !== order.id);
  write(ordersKey(restaurantId), [order, ...list].slice(0, MAX_ORDERS));
}

export function getMyCustomer(restaurantId: string): MyCustomer {
  const c = read<Partial<MyCustomer>>(customerKey(restaurantId), {});
  return { name: c.name ?? "", phone: c.phone ?? "", table: c.table ?? "", token: c.token, token_at: c.token_at };
}

export function saveMyCustomer(restaurantId: string, c: MyCustomer) {
  write(customerKey(restaurantId), c);
}

/** ¿Es de hoy (hora local del teléfono)? */
export function isToday(iso: string): boolean {
  const d = new Date(iso);
  const n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
}
