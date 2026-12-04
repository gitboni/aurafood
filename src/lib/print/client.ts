"use client";

// Llamadas del navegador a /api/print. Nunca bloquean la venta: si la
// impresora falla, el trabajo queda en la cola y se avisa en pantalla.
import { toast } from "sonner";

type Result = { printed: number; failed: { printer: string; error?: string }[]; results: unknown[] };

async function call(body: Record<string, unknown>): Promise<Result | null> {
  try {
    const res = await fetch("/api/print", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => null)) as (Result & { error?: string }) | null;
    if (!res.ok) {
      if (data?.error) toast.error(`Impresión: ${data.error}`);
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

function report(r: Result | null, what: string, quietIfNone = true) {
  if (!r) return;
  for (const f of r.failed) toast.error(`No se imprimió ${what} en ${f.printer}: ${f.error ?? "error"}. Queda en la cola y se reintenta.`, { duration: 8000 });
  if (!quietIfNone && r.results.length === 0) toast.info(`No hay impresora de red configurada para ${what}`);
}

/** Comanda a cocina/bar. Sin `reprint`, las estaciones que ya la imprimieron no la repiten. */
export async function printKitchenOrder(orderId: string, reprint = false) {
  const r = await call({ action: "kitchen", order_id: orderId, reprint });
  report(r, "la comanda", !reprint);
  if (reprint && r?.printed) toast.success("Comanda reimpresa");
  return r;
}

/** Factura en la impresora de caja (una o varias cuentas cobradas juntas). */
export async function printReceiptOrders(orderIds: string[], paymentMethod?: string, amountPaid?: number, manual = false) {
  const r = await call({ action: "receipt", order_ids: orderIds, payment_method: paymentMethod, amount_paid: amountPaid });
  report(r, "la factura", !manual);
  if (manual && r?.printed) toast.success("Factura enviada a la impresora");
  return r;
}

export async function printTestPage(printerId: string) {
  return call({ action: "test", printer_id: printerId });
}

export async function retryPrintJob(jobId: string) {
  return call({ action: "retry", job_id: jobId });
}
