// ============================================================
// Cálculo de la factura (pantalla, impresión y ticket térmico).
// Módulo puro: se prueba con `npm test`.
//
// Orden de los importes:
//   subtotal (suma de líneas)
//   − descuento
//   = importe gravado            ← el ITBIS se aplica solo aquí
//   (+ ITBIS si es "añadido")
//   + propina                    ← la propina NO lleva ITBIS
//   = total
// ============================================================

export type InvoiceSettings = {
  tax_enabled?: boolean | null;
  tax_rate?: number | null;
  tax_label?: string | null;
  tax_inclusive?: boolean | null;
};

export type InvoiceOrder = {
  total: number;
  subtotal?: number | null;
  discount_amount?: number | null;
  discount_percent?: number | null;
  tip?: number | null;
  ncf?: string | null;
  ncf_type?: string | null;
  order_items?: { quantity: number }[] | null;
};

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export function invoiceTotals(order: InvoiceOrder, settings: InvoiceSettings | null | undefined) {
  const total = r2(order.total);
  const tip = r2(order.tip ?? 0);
  const discount = r2(order.discount_amount ?? 0);
  const subtotal = r2(Number(order.subtotal) > 0 ? Number(order.subtotal) : total - tip + discount);
  const taxable = r2(subtotal - discount);

  const enabled = !!settings?.tax_enabled;
  const rate = enabled ? (Number(settings?.tax_rate ?? 18) || 0) / 100 : 0;
  const inclusive = settings?.tax_inclusive ?? true;

  let tax = 0;
  let net = taxable;
  if (enabled && rate > 0) {
    if (inclusive) {
      net = r2(taxable / (1 + rate));
      tax = r2(taxable - net);
    } else {
      // Se toma lo realmente cobrado para que siempre cuadre con el total
      const charged = r2(total - tip - taxable);
      tax = charged > 0 ? charged : r2(taxable * rate);
      net = taxable;
    }
  }

  return {
    subtotal,
    discount,
    discountPct: Number(order.discount_percent) || 0,
    taxable,
    net,
    tax,
    tip,
    total,
    taxEnabled: enabled && rate > 0,
    taxRatePct: r2(rate * 100),
    taxLabel: settings?.tax_label || "ITBIS",
    taxInclusive: inclusive,
    items: (order.order_items ?? []).reduce((s, i) => s + (Number(i.quantity) || 0), 0),
  };
}

/** Título del documento según el tipo de NCF (DGII). */
export const NCF_DOC_TITLES: Record<string, string> = {
  B01: "Factura de Crédito Fiscal",
  B02: "Factura de Consumo",
  B03: "Nota de Débito",
  B04: "Nota de Crédito",
  B11: "Comprobante de Compras",
  B12: "Registro Único de Ingresos",
  B13: "Comprobante para Gastos Menores",
  B14: "Factura de Régimen Especial",
  B15: "Factura Gubernamental",
  B16: "Comprobante para Exportaciones",
  B17: "Comprobante para Pagos al Exterior",
};

export function invoiceTitle(order: Pick<InvoiceOrder, "ncf" | "ncf_type">): { title: string; fiscal: boolean } {
  if (order.ncf) {
    const tipo = order.ncf_type || order.ncf.slice(0, 3);
    return { title: NCF_DOC_TITLES[tipo] ?? "Comprobante Fiscal", fiscal: true };
  }
  return { title: "Comprobante de Venta", fiscal: false };
}

/** Número de la secuencia contenido en un NCF (B0200000012 → 12). */
export function ncfNumber(ncf: string, prefix: string): number | null {
  if (!ncf.startsWith(prefix)) return null;
  const n = Number.parseInt(ncf.slice(prefix.length), 10);
  return Number.isFinite(n) ? n : null;
}

/** Quita tildes y signos no ASCII para impresoras térmicas (code page 437/850). */
export function toPrinterText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[¡]/g, "!")
    .replace(/[¿]/g, "?")
    .replace(/[ñ]/g, "n")
    .replace(/[Ñ]/g, "N")
    .replace(/[–—·]/g, "-")
    .replace(/[•●]/g, "*")
    .replace(/[^\x00-\x7F]/g, "");
}
