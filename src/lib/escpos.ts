"use client";

import { Order, Settings } from "@/lib/types";
import { invoiceTitle, invoiceTotals, toPrinterText } from "@/lib/invoice";

// ESC/POS command bytes
const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

function bytes(...arr: number[]) { return new Uint8Array(arr); }

function concat(parts: (Uint8Array | string)[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks = parts.map((p) => (typeof p === "string" ? enc.encode(toPrinterText(p)) : p));
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

const INIT = bytes(ESC, 0x40);
const ALIGN_LEFT = bytes(ESC, 0x61, 0);
const ALIGN_CENTER = bytes(ESC, 0x61, 1);
const ALIGN_RIGHT = bytes(ESC, 0x61, 2);
const BOLD_ON = bytes(ESC, 0x45, 1);
const BOLD_OFF = bytes(ESC, 0x45, 0);
const SIZE_DOUBLE = bytes(GS, 0x21, 0x11); // double width + height
const SIZE_NORMAL = bytes(GS, 0x21, 0x00);
const CUT = bytes(GS, 0x56, 0x42, 0x00);
const FEED = (n: number) => bytes(ESC, 0x64, n);

const WIDTH = 32; // 58mm paper, font A

function pad(s: string, n: number, char = " ") { return s.length >= n ? s.slice(0, n) : s + char.repeat(n - s.length); }
function padR(s: string, n: number) { return s.length >= n ? s.slice(0, n) : " ".repeat(n - s.length) + s; }
function row(left: string, right: string) {
  const r = padR(right, 12);
  const lWidth = WIDTH - r.length;
  return pad(left, lWidth) + r + "\n";
}
function line(char = "-") { return char.repeat(WIDTH) + "\n"; }

export function buildReceiptEscPos(
  order: Order,
  settings: Settings,
  paymentMethod?: "cash" | "card" | "transfer" | "mixed",
  amountPaid?: number,
  ncfExpires?: string | null
): Uint8Array {
  const d = new Date(order.created_at);
  const dateStr = d.toLocaleDateString("es-DO");
  const timeStr = d.toLocaleTimeString("es-DO", { hour: "2-digit", minute: "2-digit" });
  // Mismo cálculo que la factura en pantalla (lib/invoice.ts)
  const t = invoiceTotals(order, settings);
  const doc = invoiceTitle(order);
  const m = (n: number) => `$${(Number(n) || 0).toFixed(2)}`;
  const change = paymentMethod === "cash" && amountPaid != null ? amountPaid - t.total : null;
  const pmLabel = paymentMethod === "cash" ? "Efectivo" : paymentMethod === "card" ? "Tarjeta" : paymentMethod === "transfer" ? "Transferencia" : paymentMethod === "mixed" ? "Mixto" : "";
  const typeLabel = order.order_type === "takeout" ? "Para llevar" : order.order_type === "delivery" ? "Delivery" : "Comer aqui";

  const parts: (Uint8Array | string)[] = [];
  parts.push(INIT);

  // Emisor
  parts.push(ALIGN_CENTER, BOLD_ON, SIZE_DOUBLE);
  parts.push(`${settings.restaurant_name}\n`);
  parts.push(SIZE_NORMAL, BOLD_OFF);
  if (settings.razon_social && settings.razon_social !== settings.restaurant_name) parts.push(`${settings.razon_social}\n`);
  if (settings.rnc) parts.push(`RNC ${settings.rnc}\n`);
  else if (settings.rfc) parts.push(`RFC ${settings.rfc}\n`);
  if (settings.address) parts.push(`${settings.address}\n`);
  if (settings.phone) parts.push(`Tel. ${settings.phone}\n`);
  parts.push(line("="));

  // Documento
  parts.push(BOLD_ON, `${doc.title.toUpperCase()}\n`, BOLD_OFF);
  if (doc.fiscal) {
    parts.push(BOLD_ON, `NCF ${order.ncf}\n`, BOLD_OFF);
    if (ncfExpires) {
      const exp = new Date(ncfExpires.length <= 10 ? `${ncfExpires}T12:00:00` : ncfExpires);
      parts.push(`Valido hasta ${exp.toLocaleDateString("es-DO")}\n`);
    }
  } else {
    parts.push("Sin valor fiscal\n");
  }
  parts.push(line("-"));

  // Datos de la venta
  parts.push(ALIGN_LEFT);
  parts.push(row(`Folio #${String(order.order_number).padStart(4, "0")}`, order.source === "qr" ? "QR" : "Caja"));
  parts.push(row(dateStr, timeStr));
  parts.push(row("Servicio", typeLabel));
  if (order.customer_table) parts.push(row("Mesa", order.customer_table));
  if (order.customer_name) parts.push(`Cliente: ${order.customer_name}\n`);
  if (order.order_type === "delivery" && order.customer_phone) parts.push(`Tel: ${order.customer_phone}\n`);
  if (order.customer_rnc) {
    const docLabel = order.customer_doc_type === "cedula" ? "Cedula" : order.customer_doc_type === "passport" ? "Pasaporte" : "RNC";
    parts.push(BOLD_ON, `${docLabel} cliente: ${order.customer_rnc}\n`, BOLD_OFF);
    if (order.customer_razon_social) parts.push(`${order.customer_razon_social}\n`);
  }
  parts.push(line("-"));

  // Productos
  for (const it of order.order_items ?? []) {
    parts.push(row(`${it.quantity} ${it.product_name}`, m(Number(it.subtotal))));
    if (it.quantity > 1) parts.push(`   ${it.quantity} x ${m(Number(it.unit_price))}\n`);
    if (it.notes) parts.push(`   > ${it.notes}\n`);
  }
  parts.push(`${t.items} articulo${t.items === 1 ? "" : "s"}\n`);
  parts.push(line("-"));

  // Importes
  parts.push(row("Subtotal", m(t.subtotal)));
  if (t.discount > 0) parts.push(row(`Descuento${t.discountPct ? ` ${t.discountPct}%` : ""}`, `-${m(t.discount)}`));
  if (t.taxEnabled) {
    parts.push(row(`Base sin ${t.taxLabel}`, m(t.net)));
    parts.push(row(`${t.taxLabel} ${t.taxRatePct}%${t.taxInclusive ? " incl." : ""}`, m(t.tax)));
  }
  if (t.tip > 0) parts.push(row("Propina", m(t.tip)));

  parts.push(line("="));
  parts.push(BOLD_ON, SIZE_DOUBLE);
  parts.push(row("TOTAL", m(t.total)));
  parts.push(SIZE_NORMAL, BOLD_OFF);
  parts.push(line("="));

  // Pago
  if (paymentMethod) {
    parts.push(row("Forma de pago", pmLabel));
    const pd = order.payment_details;
    if (paymentMethod === "mixed" && pd) {
      if (pd.cash > 0) parts.push(row("  Efectivo", m(pd.cash)));
      if (pd.card > 0) parts.push(row("  Tarjeta", m(pd.card)));
      if (pd.transfer > 0) parts.push(row("  Transferencia", m(pd.transfer)));
      if (pd.change > 0) parts.push(BOLD_ON, row("Cambio", m(pd.change)), BOLD_OFF);
    }
    if (paymentMethod === "cash" && amountPaid != null) {
      parts.push(row("Recibido", m(amountPaid)));
      if (change != null && change >= 0) parts.push(BOLD_ON, row("Cambio", m(change)), BOLD_OFF);
    }
  }

  if (order.notes) {
    parts.push(line("-"));
    parts.push(`Nota: ${order.notes}\n`);
  }

  parts.push(line("="));
  parts.push(ALIGN_CENTER);
  parts.push("Gracias por su preferencia!\n");
  parts.push(doc.fiscal ? "Conserve este comprobante fiscal\n" : "No es comprobante fiscal\n");
  parts.push(FEED(3));
  parts.push(CUT);

  return concat(parts);
}

// Kitchen comanda — big text, items + notes, NO prices
export function buildKitchenTicket(order: Order): Uint8Array {
  const d = new Date(order.created_at);
  const timeStr = d.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
  const typeLabel = order.order_type === "takeout" ? "PARA LLEVAR"
    : order.order_type === "delivery" ? "DELIVERY" : "COMER AQUI";

  const parts: (Uint8Array | string)[] = [];
  parts.push(INIT, ALIGN_CENTER, BOLD_ON, SIZE_DOUBLE);
  parts.push(`COMANDA #${String(order.order_number).padStart(4, "0")}\n`);
  parts.push(SIZE_NORMAL, BOLD_OFF);
  parts.push(`${typeLabel}  ${timeStr}\n`);
  if (order.source === "qr") parts.push("** PEDIDO QR **\n");
  parts.push(ALIGN_LEFT, line("="));
  if (order.customer_name) parts.push(`Cliente: ${order.customer_name}\n`);
  if (order.customer_table) parts.push(`Mesa: ${order.customer_table}\n`);
  if (order.customer_name || order.customer_table) parts.push(line("-"));

  parts.push(BOLD_ON, SIZE_DOUBLE);
  for (const it of order.order_items ?? []) {
    parts.push(`${it.quantity}x ${it.product_name}\n`);
    if (it.notes) { parts.push(SIZE_NORMAL, `   > ${it.notes}\n`, SIZE_DOUBLE); }
  }
  parts.push(SIZE_NORMAL, BOLD_OFF);

  if (order.notes) { parts.push(line("-"), `NOTA: ${order.notes}\n`); }
  parts.push(FEED(3), CUT);
  return concat(parts);
}

// Auto-print to an ALREADY-AUTHORIZED USB printer (no user gesture needed).
// Returns true if printed, false if no paired device / failed.
export async function autoPrintEscPos(payload: Uint8Array): Promise<boolean> {
  const nav = typeof navigator !== "undefined"
    ? (navigator as Navigator & { usb?: { getDevices: () => Promise<unknown[]> } }) : null;
  if (!nav?.usb) return false;
  try {
    const devices = await nav.usb.getDevices() as {
      open: () => Promise<void>;
      selectConfiguration: (n: number) => Promise<void>;
      claimInterface: (n: number) => Promise<void>;
      configuration: { interfaces: { interfaceNumber: number; alternate: { endpoints: { direction: string; endpointNumber: number }[] } }[] } | null;
      transferOut: (n: number, data: Uint8Array) => Promise<unknown>;
      close: () => Promise<void>;
    }[];
    if (!devices || devices.length === 0) return false;
    const device = devices[0];
    await device.open();
    if (!device.configuration) await device.selectConfiguration(1);
    const iface = device.configuration!.interfaces[0];
    await device.claimInterface(iface.interfaceNumber);
    const ep = iface.alternate.endpoints.find((e) => e.direction === "out");
    if (!ep) throw new Error("no OUT endpoint");
    await device.transferOut(ep.endpointNumber, payload);
    await device.close();
    return true;
  } catch {
    return false;
  }
}

// Pair a printer once (requires user gesture) so auto-print can use it later.
export async function pairPrinter(): Promise<boolean> {
  const nav = typeof navigator !== "undefined"
    ? (navigator as Navigator & { usb?: { requestDevice: (opts: object) => Promise<unknown> } }) : null;
  if (!nav?.usb) return false;
  try {
    await nav.usb.requestDevice({ filters: [{ classCode: 7 }] });
    return true;
  } catch {
    return false;
  }
}

// Try Web USB → fallback to download .bin
export async function printEscPos(payload: Uint8Array, filename = "ticket.bin"): Promise<"web-usb" | "download"> {
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { usb?: { requestDevice: (opts: object) => Promise<unknown> } }) : null;
  if (nav?.usb) {
    try {
      // Many thermal printers identify as USB class 7 (printer)
      const device = await nav.usb.requestDevice({ filters: [{ classCode: 7 }] }) as {
        open: () => Promise<void>;
        selectConfiguration: (n: number) => Promise<void>;
        claimInterface: (n: number) => Promise<void>;
        configuration: { interfaces: { interfaceNumber: number; alternate: { endpoints: { direction: string; endpointNumber: number }[] } }[] };
        transferOut: (n: number, data: Uint8Array) => Promise<unknown>;
        close: () => Promise<void>;
      };
      await device.open();
      if (!device.configuration) await device.selectConfiguration(1);
      const iface = device.configuration.interfaces[0];
      await device.claimInterface(iface.interfaceNumber);
      const ep = iface.alternate.endpoints.find((e) => e.direction === "out");
      if (!ep) throw new Error("no OUT endpoint");
      await device.transferOut(ep.endpointNumber, payload);
      await device.close();
      return "web-usb";
    } catch {
      // fall through to download
    }
  }
  // Download as .bin so the user can pipe to printer
  const blob = new Blob([new Uint8Array(payload)], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
  return "download";
}
