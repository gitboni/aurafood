// ============================================================
// Servicio de impresión (solo servidor).
//   • Comanda: al entrar un pedido (POS o QR) se reparte por estación
//     según las categorías de cada impresora y se imprime una sola vez.
//   • Factura: al cobrar, en la impresora de caja (abre la gaveta).
//   • Cada impresión queda en print_jobs; si falla se reintenta sola
//     y caja ve el aviso para reintentar a mano.
// ============================================================
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Order, OrderItem, Settings } from "@/lib/types";
import { ncfNumber } from "@/lib/invoice";
import { buildKitchenTicket, buildReceiptTicket, buildTestTicket, type ComboContents, type PaperWidth } from "./tickets";
import { sendToPrinter } from "./network";
import { mesaLabel } from "@/lib/table-label";

export type PrinterRow = {
  id: string;
  restaurant_id: string;
  name: string;
  host: string;
  port: number;
  paper_width: number;
  prints_receipts: boolean;
  prints_kitchen: boolean;
  category_ids: string[] | null;
  open_drawer: boolean;
  beep: boolean;
  active: boolean;
};

export type JobResult = { job_id: string; printer: string; status: "done" | "error"; error?: string };

const MAX_ATTEMPTS = 5;
const paperOf = (p: PrinterRow): PaperWidth => (Number(p.paper_width) === 58 ? 58 : 80);
const toB64 = (data: Uint8Array) => Buffer.from(data).toString("base64");

async function activePrinters(db: SupabaseClient, restaurantId: string) {
  const { data } = await db.from("printers").select("*").eq("restaurant_id", restaurantId).eq("active", true);
  return (data ?? []) as PrinterRow[];
}

/** Crea el trabajo en la cola y lo intenta imprimir enseguida. */
async function enqueue(
  db: SupabaseClient,
  printer: PrinterRow,
  job: { kind: string; order_id: string | null; label: string; payload: Uint8Array }
): Promise<JobResult> {
  const { data, error } = await db
    .from("print_jobs")
    .insert({
      restaurant_id: printer.restaurant_id,
      printer_id: printer.id,
      kind: job.kind,
      order_id: job.order_id,
      label: job.label,
      payload: toB64(job.payload),
      status: "queued",
    })
    .select("id")
    .single();
  if (error || !data) return { job_id: "", printer: printer.name, status: "error", error: error?.message ?? "No se pudo encolar" };
  ensureRetryWorker(db);
  return processJob(db, data.id as string);
}

/** Envía un trabajo a su impresora. Lo "reserva" primero para no imprimirlo dos veces. */
export async function processJob(db: SupabaseClient, jobId: string): Promise<JobResult> {
  const { data: claimed } = await db
    .from("print_jobs")
    .update({ status: "printing" })
    .eq("id", jobId)
    .in("status", ["queued", "error"])
    .select("id, payload, attempts, printer_id")
    .maybeSingle();
  if (!claimed) return { job_id: jobId, printer: "", status: "error", error: "El trabajo ya se está imprimiendo o ya salió" };

  const { data: printer } = await db.from("printers").select("*").eq("id", claimed.printer_id).maybeSingle();
  const attempts = Number(claimed.attempts || 0) + 1;
  if (!printer) {
    await db.from("print_jobs").update({ status: "error", attempts, last_error: "La impresora ya no existe" }).eq("id", jobId);
    return { job_id: jobId, printer: "", status: "error", error: "La impresora ya no existe" };
  }
  const p = printer as PrinterRow;
  try {
    await sendToPrinter(p.host, Number(p.port) || 9100, new Uint8Array(Buffer.from(String(claimed.payload), "base64")));
    await db.from("print_jobs").update({ status: "done", attempts, last_error: null, printed_at: new Date().toISOString() }).eq("id", jobId);
    return { job_id: jobId, printer: p.name, status: "done" };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db.from("print_jobs").update({ status: "error", attempts, last_error: msg }).eq("id", jobId);
    return { job_id: jobId, printer: p.name, status: "error", error: msg };
  }
}

// ── Reintentos automáticos ───────────────────────────────────
// Mientras el servidor esté encendido, cada 30 s reintenta lo que falló
// en los últimos 30 min (impresora sin papel, apagada un momento…).
type G = typeof globalThis & { __aurafoodPrintWorker?: ReturnType<typeof setInterval> };
function ensureRetryWorker(db: SupabaseClient) {
  const g = globalThis as G;
  if (g.__aurafoodPrintWorker) return;
  g.__aurafoodPrintWorker = setInterval(async () => {
    try {
      const since = new Date(Date.now() - 30 * 60_000).toISOString();
      const { data } = await db
        .from("print_jobs")
        .select("id")
        .in("status", ["queued", "error"])
        .lt("attempts", MAX_ATTEMPTS)
        .gte("created_at", since)
        .order("created_at")
        .limit(20);
      for (const j of data ?? []) await processJob(db, j.id as string);
    } catch { /* se reintenta en la próxima vuelta */ }
  }, 30_000);
  g.__aurafoodPrintWorker.unref?.();
}

// ── Comanda ──────────────────────────────────────────────────

async function loadOrder(db: SupabaseClient, orderId: string) {
  const { data } = await db.from("orders").select("*, order_items(*)").eq("id", orderId).maybeSingle();
  return (data as Order | null) ?? null;
}

/**
 * Imprime la comanda de un pedido en cada estación que le toca.
 * Sin `reprint`, una estación que ya la imprimió no la repite.
 */
export async function printKitchen(db: SupabaseClient, orderId: string, opts: { reprint?: boolean } = {}): Promise<JobResult[]> {
  const order = await loadOrder(db, orderId);
  if (!order || order.status === "cancelled" || !order.restaurant_id) return [];
  const printers = (await activePrinters(db, order.restaurant_id)).filter((p) => p.prints_kitchen);
  if (!printers.length) return [];

  const items = (order.order_items ?? []) as OrderItem[];
  const productIds = [...new Set(items.map((i) => i.product_id).filter(Boolean))];
  const comboIds = [...new Set(items.map((i) => i.combo_id).filter(Boolean) as string[])];
  const { data: comboRows } = comboIds.length
    ? await db.from("combo_items").select("combo_id, product_id, product_name, quantity").in("combo_id", comboIds)
    : { data: [] as { combo_id: string; product_id: string; product_name: string; quantity: number }[] };
  const allProductIds = [...new Set([...productIds, ...(comboRows ?? []).map((c) => c.product_id)])];
  const { data: prodRows } = allProductIds.length
    ? await db.from("products").select("id, category_id").in("id", allProductIds)
    : { data: [] as { id: string; category_id: string | null }[] };
  const categoryOf = new Map((prodRows ?? []).map((p) => [p.id as string, p.category_id as string | null]));

  // Contenido de cada combo para una estación: solo lo que le toca preparar
  // (el postre del combo a cocina, el jugo al bar)
  const contentsFor = (cats: Set<string> | null): ComboContents => {
    const out: ComboContents = {};
    for (const c of comboRows ?? []) {
      const cat = categoryOf.get(c.product_id) ?? "";
      if (cats && !cats.has(cat)) continue;
      (out[c.combo_id] ??= []).push({ name: c.product_name, quantity: Number(c.quantity) || 1 });
    }
    return out;
  };
  const lineInStation = (it: OrderItem, cats: Set<string> | null, contents: ComboContents) =>
    !cats || (it.combo_id ? !!contents[it.combo_id]?.length : cats.has(categoryOf.get(it.product_id) ?? ""));

  const results: JobResult[] = [];
  for (const p of printers) {
    const cats = Array.isArray(p.category_ids) && p.category_ids.length ? new Set(p.category_ids) : null;
    const comboContents = contentsFor(cats);
    const mine = items.filter((it) => lineInStation(it, cats, comboContents));
    if (!mine.length) continue;
    if (!opts.reprint) {
      const { data: prev } = await db.from("print_jobs").select("id").eq("order_id", order.id).eq("printer_id", p.id).eq("kind", "kitchen").limit(1);
      if (prev?.length) continue;
    }
    const payload = buildKitchenTicket(order, {
      paper: paperOf(p),
      station: printers.length > 1 ? p.name : null,
      items: mine,
      comboContents,
      reprint: !!opts.reprint,
      beep: p.beep,
    });
    results.push(await enqueue(db, p, {
      kind: "kitchen",
      order_id: order.id,
      label: `${opts.reprint ? "Reimpresión comanda" : "Comanda"} #${order.order_number}${order.customer_table ? ` · ${mesaLabel(order.customer_table)}` : ""}`,
      payload,
    }));
  }
  return results;
}

// ── Factura ──────────────────────────────────────────────────

/** Une varias cuentas cobradas juntas en una factura (la del NCF primero). */
function mergeForReceipt(orders: Order[]): Order {
  if (orders.length === 1) return orders[0];
  const head = orders.find((o) => o.ncf) ?? orders[0];
  const sum = (k: "total" | "subtotal" | "tip" | "discount_amount") =>
    +orders.reduce((s, o) => s + Number((o as Record<string, unknown>)[k] ?? 0), 0).toFixed(2);
  return {
    ...head,
    customer_name: null,
    total: sum("total"),
    subtotal: sum("subtotal"),
    tip: sum("tip"),
    discount_amount: sum("discount_amount"),
    notes: null,
    order_items: orders.flatMap((o) => o.order_items ?? []),
  };
}

async function ncfExpiry(db: SupabaseClient, order: Order): Promise<string | null> {
  if (!order.ncf || !order.restaurant_id) return null;
  const { data } = await db
    .from("ncf_sequences")
    .select("prefix, range_start, range_end, expires_at")
    .eq("restaurant_id", order.restaurant_id)
    .eq("tipo", order.ncf_type ?? order.ncf.slice(0, 3));
  const seq = (data ?? []).find((s) => {
    const n = ncfNumber(order.ncf!, String(s.prefix));
    return n != null && n >= Number(s.range_start) && n <= Number(s.range_end);
  });
  return (seq?.expires_at as string | undefined) ?? null;
}

/**
 * Imprime la factura de una o varias órdenes cobradas juntas.
 * Si ya salió antes, la marca como COPIA y no abre la gaveta.
 */
export async function printReceipt(
  db: SupabaseClient,
  orderIds: string[],
  opts: { paymentMethod?: "cash" | "card" | "transfer" | "mixed"; amountPaid?: number } = {}
): Promise<JobResult[]> {
  const { data } = await db.from("orders").select("*, order_items(*)").in("id", orderIds);
  const orders = (data ?? []) as Order[];
  if (!orders.length || !orders[0].restaurant_id) return [];
  const restaurantId = orders[0].restaurant_id;
  if (orders.some((o) => o.restaurant_id !== restaurantId)) return [];
  const printers = (await activePrinters(db, restaurantId)).filter((p) => p.prints_receipts);
  if (!printers.length) return [];

  const merged = mergeForReceipt(orders);
  const { data: settings } = await db.from("settings").select("*").eq("restaurant_id", restaurantId).maybeSingle();
  const expires = await ncfExpiry(db, merged);
  const { data: prev } = await db.from("print_jobs").select("id").eq("order_id", merged.id).eq("kind", "receipt").eq("status", "done").limit(1);
  const copy = !!prev?.length;

  const results: JobResult[] = [];
  for (const p of printers) {
    const payload = buildReceiptTicket(merged, (settings ?? {}) as Settings, {
      paper: paperOf(p),
      paymentMethod: opts.paymentMethod ?? (merged.payment_method as "cash" | "card" | "transfer" | "mixed"),
      amountPaid: copy ? undefined : opts.amountPaid,
      ncfExpires: expires,
      openDrawer: p.open_drawer && !copy,
      reprint: copy,
    });
    results.push(await enqueue(db, p, {
      kind: "receipt",
      order_id: merged.id,
      label: `${copy ? "Copia factura" : "Factura"} #${merged.order_number}${merged.ncf ? ` · ${merged.ncf}` : ""}`,
      payload,
    }));
  }
  return results;
}

// ── Prueba ───────────────────────────────────────────────────

export async function printTest(db: SupabaseClient, printerId: string): Promise<JobResult> {
  const { data } = await db.from("printers").select("*").eq("id", printerId).maybeSingle();
  if (!data) return { job_id: "", printer: "", status: "error", error: "Impresora no encontrada" };
  const p = data as PrinterRow;
  return enqueue(db, p, { kind: "test", order_id: null, label: `Prueba · ${p.name}`, payload: buildTestTicket(p.name, paperOf(p), p.open_drawer) });
}
