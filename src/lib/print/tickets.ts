// ============================================================
// Tickets ESC/POS (comanda y factura) para impresoras térmicas.
// Sin dependencias de navegador: los usa el servidor para imprimir
// en impresoras de red y el navegador para la impresión USB antigua.
// Ancho: papel de 58 mm = 32 caracteres; 80 mm = 48 caracteres.
// ============================================================
import { invoiceTitle, invoiceTotals, toPrinterText, type InvoiceSettings } from "../invoice.ts";
import type { Order, OrderItem, Settings } from "../types.ts";
import { mesaLabel, mesaShort } from "../table-label.ts";

const ESC = 0x1b;
const GS = 0x1d;
const b = (...arr: number[]) => new Uint8Array(arr);

const INIT = b(ESC, 0x40);
const ALIGN_LEFT = b(ESC, 0x61, 0);
const ALIGN_CENTER = b(ESC, 0x61, 1);
const BOLD_ON = b(ESC, 0x45, 1);
const BOLD_OFF = b(ESC, 0x45, 0);
const SIZE_DOUBLE = b(GS, 0x21, 0x11);
const SIZE_TALL = b(GS, 0x21, 0x01); // doble alto, ancho normal: cabe el doble de texto por línea
const SIZE_NORMAL = b(GS, 0x21, 0x00);
const CUT = b(GS, 0x56, 0x42, 0x00);
const FEED = (n: number) => b(ESC, 0x64, n);
/** Abre la gaveta de efectivo conectada a la impresora (pin 2). */
const DRAWER_KICK = b(ESC, 0x70, 0x00, 0x19, 0xfa);
/** Pitido de la impresora (modelos compatibles), útil en cocina. */
const BEEP = b(ESC, 0x42, 0x03, 0x02);

export type PaperWidth = 58 | 80;
export const charsFor = (paper: PaperWidth) => (paper === 80 ? 48 : 32);

function concat(parts: (Uint8Array | string)[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks = parts.map((p) => (typeof p === "string" ? enc.encode(toPrinterText(p)) : p));
  const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

/** Utilidades de maquetación para un ancho dado. */
function layout(width: number) {
  const pad = (s: string, n: number) => (s.length >= n ? s.slice(0, n) : s + " ".repeat(n - s.length));
  const padR = (s: string, n: number) => (s.length >= n ? s.slice(0, n) : " ".repeat(n - s.length) + s);
  const rightW = width >= 48 ? 14 : 12;
  return {
    width,
    row: (left: string, right: string) => {
      const r = padR(right, rightW);
      return pad(left, width - r.length) + r + "\n";
    },
    line: (char = "-") => char.repeat(width) + "\n",
    /** Parte un texto largo en líneas del ancho, con sangría. */
    wrap: (text: string, indent = "", w = width) => {
      const words = text.split(/\s+/).filter(Boolean);
      const lines: string[] = [];
      let cur = indent;
      for (const word of words) {
        if ((cur + (cur.trim() ? " " : "") + word).length > w && cur.trim()) {
          lines.push(cur);
          cur = indent + word;
        } else {
          cur = cur.trim() ? `${cur} ${word}` : indent + word;
        }
      }
      if (cur.trim()) lines.push(cur);
      return lines.map((l) => l + "\n").join("");
    },
  };
}

// ── Comanda ──────────────────────────────────────────────────

export type ComboContents = Record<string, { name: string; quantity: number }[]>;

export type KitchenTicketOptions = {
  paper?: PaperWidth;
  /** Nombre de la estación (Cocina, Bar…) que se imprime arriba */
  station?: string | null;
  /** Solo estas líneas (reparto por estación); por defecto todas */
  items?: OrderItem[];
  /** Productos incluidos en cada combo, para que cocina sepa qué preparar */
  comboContents?: ComboContents;
  reprint?: boolean;
  beep?: boolean;
};

const TYPE_LABEL: Record<string, string> = { takeout: "PARA LLEVAR", delivery: "DELIVERY", dine_in: "COMER AQUI" };

/** Comanda: letra grande, sin precios, con opciones, notas y contenido de combos. */
export function buildKitchenTicket(order: Order, opts: KitchenTicketOptions = {}): Uint8Array {
  const L = layout(charsFor(opts.paper ?? 58));
  const tall = L.width >= 48; // en 80 mm la letra doble alto cabe holgada
  const items = opts.items ?? order.order_items ?? [];
  const time = new Date(order.created_at).toLocaleTimeString("es-DO", { hour: "2-digit", minute: "2-digit", hour12: false });

  const p: (Uint8Array | string)[] = [INIT];
  if (opts.beep) p.push(BEEP);
  p.push(ALIGN_CENTER);
  if (opts.reprint) p.push(BOLD_ON, "*** REIMPRESION ***\n", BOLD_OFF);
  if (opts.station) p.push(BOLD_ON, `${opts.station.toUpperCase()}\n`, BOLD_OFF);
  p.push(BOLD_ON, SIZE_DOUBLE, `#${String(order.order_number).padStart(4, "0")}\n`);
  if (order.customer_table) p.push(`${mesaLabel(order.customer_table).toUpperCase()}\n`);
  p.push(SIZE_NORMAL, BOLD_OFF);
  p.push(`${TYPE_LABEL[order.order_type] ?? "COMER AQUI"}  ${time}${order.source === "qr" ? "  QR" : ""}\n`);
  if (order.customer_name) p.push(`${order.customer_name}\n`);
  p.push(ALIGN_LEFT, L.line("="));

  for (const it of items) {
    p.push(BOLD_ON, tall ? SIZE_TALL : SIZE_DOUBLE);
    p.push(tall ? L.wrap(`${it.quantity}x ${it.product_name}`) : `${it.quantity}x ${it.product_name}\n`);
    p.push(SIZE_NORMAL, BOLD_OFF);
    const inside = it.combo_id ? opts.comboContents?.[it.combo_id] : undefined;
    for (const c of inside ?? []) p.push(L.wrap(`- ${c.quantity * it.quantity}x ${c.name}`, "   "));
    if (it.notes) p.push(BOLD_ON, L.wrap(`> ${it.notes}`, "   "), BOLD_OFF);
  }

  if (order.notes) p.push(L.line("-"), BOLD_ON, L.wrap(`NOTA: ${order.notes}`), BOLD_OFF);
  p.push(L.line("-"));
  p.push(ALIGN_CENTER, `${items.reduce((s, i) => s + Number(i.quantity || 0), 0)} articulos\n`);
  p.push(FEED(3), CUT);
  return concat(p);
}

// ── Factura ──────────────────────────────────────────────────

export type ReceiptOptions = {
  paper?: PaperWidth;
  paymentMethod?: "cash" | "card" | "transfer" | "mixed";
  amountPaid?: number;
  ncfExpires?: string | null;
  openDrawer?: boolean;
  reprint?: boolean;
};

const PM_LABEL: Record<string, string> = { cash: "Efectivo", card: "Tarjeta", transfer: "Transferencia", mixed: "Mixto" };
const TYPE_RECEIPT: Record<string, string> = { takeout: "Para llevar", delivery: "Delivery", dine_in: "Comer aqui" };

export function buildReceiptTicket(order: Order, settings: Settings | (InvoiceSettings & Partial<Settings>), opts: ReceiptOptions = {}): Uint8Array {
  const L = layout(charsFor(opts.paper ?? 58));
  const d = new Date(order.created_at);
  const t = invoiceTotals(order, settings as InvoiceSettings);
  const doc = invoiceTitle(order);
  const m = (n: number) => `$${(Number(n) || 0).toFixed(2)}`;
  const pm = opts.paymentMethod;
  const change = pm === "cash" && opts.amountPaid != null ? opts.amountPaid - t.total : null;
  const s = settings as Partial<Settings>;

  const p: (Uint8Array | string)[] = [INIT];
  // La gaveta se abre al empezar, mientras imprime
  if (opts.openDrawer && (pm === "cash" || pm === "mixed")) p.push(DRAWER_KICK);

  p.push(ALIGN_CENTER, BOLD_ON, SIZE_DOUBLE, `${s.restaurant_name ?? "Mi Restaurante"}\n`, SIZE_NORMAL, BOLD_OFF);
  if (s.razon_social && s.razon_social !== s.restaurant_name) p.push(L.wrap(s.razon_social));
  if (s.rnc) p.push(`RNC ${s.rnc}\n`);
  else if (s.rfc) p.push(`RFC ${s.rfc}\n`);
  if (s.address) p.push(L.wrap(s.address));
  if (s.phone) p.push(`Tel. ${s.phone}\n`);
  p.push(L.line("="));

  if (opts.reprint) p.push(BOLD_ON, "*** COPIA ***\n", BOLD_OFF);
  p.push(BOLD_ON, `${doc.title.toUpperCase()}\n`, BOLD_OFF);
  if (doc.fiscal) {
    p.push(BOLD_ON, `NCF ${order.ncf}\n`, BOLD_OFF);
    if (opts.ncfExpires) {
      const exp = new Date(opts.ncfExpires.length <= 10 ? `${opts.ncfExpires}T12:00:00` : opts.ncfExpires);
      p.push(`Valido hasta ${exp.toLocaleDateString("es-DO")}\n`);
    }
  } else {
    p.push("Sin valor fiscal\n");
  }
  p.push(L.line("-"));

  p.push(ALIGN_LEFT);
  p.push(L.row(`Folio #${String(order.order_number).padStart(4, "0")}`, order.source === "qr" ? "QR" : "Caja"));
  p.push(L.row(d.toLocaleDateString("es-DO"), d.toLocaleTimeString("es-DO", { hour: "2-digit", minute: "2-digit", hour12: false })));
  p.push(L.row("Servicio", TYPE_RECEIPT[order.order_type] ?? "Comer aqui"));
  if (order.customer_table) p.push(L.row("Mesa", mesaShort(order.customer_table)));
  if (order.customer_name) p.push(`Cliente: ${order.customer_name}\n`);
  if (order.order_type === "delivery" && order.customer_phone) p.push(`Tel: ${order.customer_phone}\n`);
  if (order.customer_rnc) {
    const label = order.customer_doc_type === "cedula" ? "Cedula" : order.customer_doc_type === "passport" ? "Pasaporte" : "RNC";
    p.push(BOLD_ON, `${label} cliente: ${order.customer_rnc}\n`, BOLD_OFF);
    if (order.customer_razon_social) p.push(L.wrap(order.customer_razon_social));
  }
  p.push(L.line("-"));

  for (const it of order.order_items ?? []) {
    p.push(L.row(`${it.quantity} ${it.product_name}`, m(Number(it.subtotal))));
    if (it.quantity > 1) p.push(`   ${it.quantity} x ${m(Number(it.unit_price))}\n`);
    if (it.notes) p.push(L.wrap(`> ${it.notes}`, "   "));
  }
  p.push(`${t.items} articulo${t.items === 1 ? "" : "s"}\n`);
  p.push(L.line("-"));

  p.push(L.row("Subtotal", m(t.subtotal)));
  if (t.discount > 0) p.push(L.row(`Descuento${t.discountPct ? ` ${t.discountPct}%` : ""}`, `-${m(t.discount)}`));
  if (t.taxEnabled) {
    p.push(L.row(`Base sin ${t.taxLabel}`, m(t.net)));
    p.push(L.row(`${t.taxLabel} ${t.taxRatePct}%${t.taxInclusive ? " incl." : ""}`, m(t.tax)));
  }
  if (t.tip > 0) p.push(L.row("Propina", m(t.tip)));
  p.push(L.line("="));
  p.push(BOLD_ON, SIZE_TALL, L.row("TOTAL", m(t.total)), SIZE_NORMAL, BOLD_OFF);
  p.push(L.line("="));

  if (pm) {
    p.push(L.row("Forma de pago", PM_LABEL[pm] ?? pm));
    const pd = order.payment_details;
    if (pm === "mixed" && pd) {
      if (pd.cash > 0) p.push(L.row("  Efectivo", m(pd.cash)));
      if (pd.card > 0) p.push(L.row("  Tarjeta", m(pd.card)));
      if (pd.transfer > 0) p.push(L.row("  Transferencia", m(pd.transfer)));
      if (pd.change > 0) p.push(BOLD_ON, L.row("Cambio", m(pd.change)), BOLD_OFF);
    }
    if (pm === "cash" && opts.amountPaid != null) {
      p.push(L.row("Recibido", m(opts.amountPaid)));
      if (change != null && change >= 0) p.push(BOLD_ON, L.row("Cambio", m(change)), BOLD_OFF);
    }
  }
  if (order.notes) p.push(L.line("-"), L.wrap(`Nota: ${order.notes}`));

  p.push(L.line("="), ALIGN_CENTER, "Gracias por su preferencia!\n");
  p.push(doc.fiscal ? "Conserve este comprobante fiscal\n" : "No es comprobante fiscal\n");
  p.push(FEED(3), CUT);
  return concat(p);
}

// ── Prueba ───────────────────────────────────────────────────

export function buildTestTicket(printerName: string, paper: PaperWidth, openDrawer = false): Uint8Array {
  const L = layout(charsFor(paper));
  const p: (Uint8Array | string)[] = [INIT];
  if (openDrawer) p.push(DRAWER_KICK);
  p.push(ALIGN_CENTER, BOLD_ON, SIZE_DOUBLE, "AuraFood\n", SIZE_NORMAL, BOLD_OFF);
  p.push("Prueba de impresion\n", L.line("="), ALIGN_LEFT);
  p.push(L.row("Impresora", printerName), L.row("Papel", `${paper} mm`));
  p.push(`Fecha: ${new Date().toLocaleString("es-DO", { hour12: false })}\n`);
  p.push(L.line("-"), "0123456789".repeat(Math.ceil(L.width / 10)).slice(0, L.width) + "\n");
  p.push(L.line("-"), ALIGN_CENTER, "Si lees esto completo, el ancho\nde papel esta bien configurado.\n");
  p.push(FEED(3), CUT);
  return concat(p);
}

/** Texto legible de un ticket (para pruebas y vista previa): quita los comandos ESC/POS. */
export function ticketToText(data: Uint8Array): string {
  const out: number[] = [];
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (c === ESC) {
      const cmd = data[i + 1];
      i += cmd === 0x40 ? 1 : cmd === 0x70 ? 4 : cmd === 0x42 ? 3 : 2; // ESC @ | ESC p m t1 t2 | ESC B n t | ESC x n
    } else if (c === GS) {
      i += data[i + 1] === 0x56 ? 3 : 2;
    } else {
      out.push(c);
    }
  }
  return new TextDecoder().decode(new Uint8Array(out));
}
