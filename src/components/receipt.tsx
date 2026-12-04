"use client";

// ============================================================
// Factura / comprobante de venta (vista previa + impresión).
// Los importes salen de lib/invoice.ts, el mismo cálculo que usa
// el ticket térmico, para que ambos digan exactamente lo mismo.
// ============================================================

import { useEffect, useState } from "react";
import Image from "next/image";
import { Order, Settings } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Printer, X, ReceiptText } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { getSettings } from "@/lib/settings";
import { createClient } from "@/lib/supabase/client";
import { buildReceiptEscPos, printEscPos } from "@/lib/escpos";
import { printReceiptOrders } from "@/lib/print/client";
import { invoiceTitle, invoiceTotals, ncfNumber } from "@/lib/invoice";
import { toast } from "sonner";

export type PaymentMethod = "cash" | "card" | "transfer" | "mixed";

const PM_LABELS: Record<PaymentMethod, string> = {
  cash: "Efectivo",
  card: "Tarjeta",
  transfer: "Transferencia",
  mixed: "Mixto",
};

const ORDER_TYPE: Record<string, string> = {
  dine_in: "Comer aquí",
  takeout: "Para llevar",
  delivery: "Delivery",
};

const DOC_LABEL: Record<string, string> = { rnc: "RNC", cedula: "Cédula", passport: "Pasaporte", other: "Documento" };

const R_WEBSITE = process.env.NEXT_PUBLIC_RESTAURANT_WEBSITE ?? "";
const money = (n: number) => `$${(Number(n) || 0).toLocaleString("es-DO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function Dashed() {
  return <div className="my-2.5 border-t border-dashed border-neutral-300" />;
}

function Row({ label, value, strong = false, muted = false }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? "font-semibold text-neutral-900" : ""} ${muted ? "text-neutral-500" : ""}`}>
      <span>{label}</span>
      <span className="tabular-nums text-right">{value}</span>
    </div>
  );
}

export function Receipt({
  order,
  orderIds,
  paymentMethod,
  amountPaid,
  autoPrinted = false,
  onClose,
}: {
  order: Order;
  /** Si la factura junta varias cuentas: todas sus órdenes */
  orderIds?: string[];
  paymentMethod?: PaymentMethod;
  amountPaid?: number;
  /** Ya se envió sola a la impresora de caja al cobrar */
  autoPrinted?: boolean;
  onClose: () => void;
}) {
  const restaurantId = (order as Order & { restaurant_id?: string }).restaurant_id;
  const [settings, setSettings] = useState<Settings | null>(null);
  const [ncfExpires, setNcfExpires] = useState<string | null>(null);
  const [netPrinter, setNetPrinter] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  // Ajustes del restaurante de ESTA orden (antes se leían los del restaurante por defecto)
  useEffect(() => {
    getSettings(restaurantId).then(setSettings);
  }, [restaurantId]);

  // ¿Hay impresora de red para facturas? Entonces "Imprimir" va directo a ella
  useEffect(() => {
    if (!restaurantId) return;
    createClient().from("printers").select("name").eq("restaurant_id", restaurantId).eq("active", true).eq("prints_receipts", true).limit(1)
      .then(({ data }) => setNetPrinter((data?.[0]?.name as string | undefined) ?? null));
  }, [restaurantId]);

  async function printNetwork() {
    setSending(true);
    await printReceiptOrders(orderIds?.length ? orderIds : [order.id], paymentMethod, amountPaid, true);
    setSending(false);
  }

  // Fecha de vencimiento de la secuencia NCF (obligatoria en el comprobante impreso)
  useEffect(() => {
    if (!order.ncf || !restaurantId) return;
    let cancelled = false;
    (async () => {
      const { data } = await createClient()
        .from("ncf_sequences")
        .select("prefix, range_start, range_end, expires_at")
        .eq("restaurant_id", restaurantId)
        .eq("tipo", order.ncf_type ?? order.ncf!.slice(0, 3));
      const seq = (data ?? []).find((s) => {
        const n = ncfNumber(order.ncf!, s.prefix);
        return n != null && n >= Number(s.range_start) && n <= Number(s.range_end);
      });
      if (!cancelled && seq?.expires_at) setNcfExpires(seq.expires_at);
    })();
    return () => { cancelled = true; };
  }, [order.ncf, order.ncf_type, restaurantId]);

  const t = invoiceTotals(order, settings);
  const doc = invoiceTitle(order);
  const name = settings?.restaurant_name ?? "Mi Restaurante";
  const razon = settings?.razon_social && settings.razon_social !== name ? settings.razon_social : null;
  const change = paymentMethod === "cash" && amountPaid != null ? amountPaid - t.total : null;
  const pd = order.payment_details;

  const d = new Date(order.created_at);
  const dateStr = d.toLocaleDateString("es-DO", { day: "2-digit", month: "2-digit", year: "numeric" });
  const timeStr = d.toLocaleTimeString("es-DO", { hour: "2-digit", minute: "2-digit" });
  const folio = String(order.order_number).padStart(4, "0");

  // QR útil: seguimiento del pedido (solo pedidos QR, que el cliente puede abrir)
  const qrUrl =
    order.source === "qr" && typeof window !== "undefined"
      ? `${window.location.origin}/menu/order/${order.id}`
      : R_WEBSITE || null;

  async function printThermal() {
    if (!settings) { toast.error("Cargando ajustes…"); return; }
    const payload = buildReceiptEscPos(order, settings, paymentMethod, amountPaid, ncfExpires);
    const mode = await printEscPos(payload, `ticket-${order.order_number}.bin`);
    toast.success(mode === "web-usb" ? "Enviado a la impresora térmica" : "Archivo .bin descargado");
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 print:static print:bg-transparent print:p-0"
      onClick={onClose}
    >
      <div
        className="theme-light flex max-h-[94vh] w-full max-w-[380px] flex-col overflow-hidden rounded-2xl bg-neutral-100 shadow-2xl print:max-h-none print:w-[80mm] print:overflow-visible print:rounded-none print:bg-white print:shadow-none"
        style={{ colorScheme: "light" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Barra de acciones (no se imprime) */}
        <div className="flex shrink-0 items-center gap-2 border-b bg-white p-3 print:hidden">
          {netPrinter ? (
            <>
              <Button onClick={printNetwork} disabled={sending} className="h-9 flex-1" size="sm" title={`Impresora: ${netPrinter}`}>
                <Printer className="mr-1.5 h-4 w-4" /> {autoPrinted ? "Reimprimir" : "Imprimir"}
              </Button>
              <Button onClick={() => window.print()} variant="outline" className="h-9" size="sm" title="Imprimir desde el navegador (otra impresora o PDF)">
                Navegador
              </Button>
            </>
          ) : (
            <>
              <Button onClick={() => window.print()} className="h-9 flex-1" size="sm">
                <Printer className="mr-1.5 h-4 w-4" /> Imprimir
              </Button>
              <Button onClick={printThermal} variant="outline" className="h-9" size="sm" title="Impresora térmica ESC/POS por USB (o descarga .bin)">
                <ReceiptText className="mr-1.5 h-4 w-4" /> Térmica
              </Button>
            </>
          )}
          <Button onClick={onClose} variant="ghost" className="h-9 w-9 p-0" size="sm" aria-label="Cerrar">
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* Papel */}
        <div className="overflow-y-auto p-4 print:overflow-visible print:p-0">
          <div
            id="receipt-content"
            className="mx-auto rounded-md bg-white px-5 py-5 font-mono text-[12px] leading-relaxed text-neutral-800 shadow-sm ring-1 ring-neutral-200 print:rounded-none print:px-2 print:shadow-none print:ring-0"
          >
            {/* Emisor */}
            <div className="text-center">
              {settings?.logo_url && (
                <div className="mb-2 flex justify-center">
                  <Image src={settings.logo_url} alt={name} width={56} height={56} className="h-14 w-14 object-contain" />
                </div>
              )}
              <p className="text-[15px] font-extrabold uppercase tracking-wide text-neutral-900">{name}</p>
              {razon && <p className="text-[11px] uppercase">{razon}</p>}
              {settings?.rnc && <p className="text-[11px]">RNC {settings.rnc}</p>}
              {!settings?.rnc && settings?.rfc && <p className="text-[11px]">RFC {settings.rfc}</p>}
              {settings?.address && <p className="text-[11px] text-neutral-500">{settings.address}</p>}
              {settings?.phone && <p className="text-[11px] text-neutral-500">Tel. {settings.phone}</p>}
            </div>

            {/* Documento */}
            <div className={`mt-3 rounded-md px-3 py-2 text-center ${doc.fiscal ? "bg-neutral-900 text-white print:bg-white print:text-neutral-900 print:ring-1 print:ring-neutral-900" : "bg-neutral-100"}`}>
              <p className="text-[12px] font-bold uppercase tracking-[0.12em]">{doc.title}</p>
              {doc.fiscal ? (
                <>
                  <p className="mt-0.5 text-[14px] font-bold tracking-wider">NCF {order.ncf}</p>
                  {ncfExpires && (
                    <p className="text-[10.5px] opacity-80">
                      Válido hasta {new Date(ncfExpires.length <= 10 ? `${ncfExpires}T12:00:00` : ncfExpires).toLocaleDateString("es-DO")}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-[10.5px] text-neutral-500">Sin valor fiscal</p>
              )}
            </div>

            {/* Datos de la venta */}
            <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11.5px]">
              <span className="text-neutral-500">Folio</span>
              <span className="text-right font-semibold">#{folio} · {order.source === "qr" ? "QR" : "Caja"}</span>
              <span className="text-neutral-500">Fecha</span>
              <span className="text-right">{dateStr} {timeStr}</span>
              {order.order_type && (
                <>
                  <span className="text-neutral-500">Servicio</span>
                  <span className="text-right">{ORDER_TYPE[order.order_type] ?? order.order_type}</span>
                </>
              )}
              {order.customer_table && (
                <>
                  <span className="text-neutral-500">Mesa</span>
                  <span className="text-right">{order.customer_table}</span>
                </>
              )}
              {order.customer_name && (
                <>
                  <span className="text-neutral-500">Cliente</span>
                  <span className="truncate text-right">{order.customer_name}</span>
                </>
              )}
              {order.order_type === "delivery" && order.customer_phone && (
                <>
                  <span className="text-neutral-500">Teléfono</span>
                  <span className="text-right">{order.customer_phone}</span>
                </>
              )}
            </div>

            {/* Cliente fiscal (B01, B14, B15) */}
            {order.customer_rnc && (
              <div className="mt-2 rounded-md border border-neutral-300 px-2.5 py-1.5 text-[11.5px]">
                <Row label={`${DOC_LABEL[order.customer_doc_type ?? "rnc"] ?? "RNC"} cliente`} value={order.customer_rnc} strong />
                {order.customer_razon_social && <p className="text-right uppercase">{order.customer_razon_social}</p>}
              </div>
            )}

            <Dashed />

            {/* Productos */}
            <div className="grid grid-cols-[2rem_1fr_auto] gap-x-2 text-[10.5px] uppercase tracking-wider text-neutral-500">
              <span>Cant</span>
              <span>Descripción</span>
              <span className="text-right">Importe</span>
            </div>
            <div className="mt-1 space-y-1.5">
              {order.order_items?.map((item) => (
                <div key={item.id} className="grid grid-cols-[2rem_1fr_auto] gap-x-2">
                  <span className="font-bold">{item.quantity}</span>
                  <span className="min-w-0">
                    <span className="break-words font-medium text-neutral-900">{item.product_name}</span>
                    {item.quantity > 1 && (
                      <span className="block text-[11px] text-neutral-500">{item.quantity} × {money(Number(item.unit_price))}</span>
                    )}
                    {item.notes && <span className="block text-[11px] italic text-neutral-500">↳ {item.notes}</span>}
                  </span>
                  <span className="tabular-nums text-right">{money(Number(item.subtotal))}</span>
                </div>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] text-neutral-500">{t.items} artículo{t.items === 1 ? "" : "s"}</p>

            <Dashed />

            {/* Importes */}
            <div className="space-y-0.5 text-[11.5px]">
              <Row label="Subtotal" value={money(t.subtotal)} />
              {t.discount > 0 && <Row label={`Descuento${t.discountPct ? ` (${t.discountPct}%)` : ""}`} value={`−${money(t.discount)}`} />}
              {t.taxEnabled && (
                <>
                  <Row label={`Base gravada (sin ${t.taxLabel})`} value={money(t.net)} muted />
                  <Row label={`${t.taxLabel} ${t.taxRatePct}%${t.taxInclusive ? " incluido" : ""}`} value={money(t.tax)} muted={t.taxInclusive} />
                </>
              )}
              {t.tip > 0 && <Row label="Propina (sin impuesto)" value={money(t.tip)} />}
            </div>
            <div className="mt-2 flex items-baseline justify-between border-y-2 border-neutral-900 py-1.5">
              <span className="text-[13px] font-bold uppercase">Total</span>
              <span className="text-[18px] font-extrabold tabular-nums text-neutral-900">{money(t.total)}</span>
            </div>

            {/* Pago */}
            {paymentMethod && (
              <div className="mt-2.5 space-y-0.5 text-[11.5px]">
                <Row label="Forma de pago" value={PM_LABELS[paymentMethod]} strong />
                {paymentMethod === "mixed" && pd && (
                  <>
                    {pd.cash > 0 && <Row label="  Efectivo" value={money(pd.cash)} />}
                    {pd.card > 0 && <Row label="  Tarjeta" value={money(pd.card)} />}
                    {pd.transfer > 0 && <Row label="  Transferencia" value={money(pd.transfer)} />}
                    {pd.people && pd.people.length > 1 && (
                      <p className="text-[11px] text-neutral-500">Cuenta dividida entre {pd.people.length} personas</p>
                    )}
                    {pd.change > 0 && <Row label="Cambio" value={money(pd.change)} strong />}
                  </>
                )}
                {paymentMethod === "cash" && amountPaid != null && (
                  <>
                    <Row label="Recibido" value={money(amountPaid)} />
                    {change != null && change >= 0 && <Row label="Cambio" value={money(change)} strong />}
                  </>
                )}
              </div>
            )}

            {order.notes && (
              <>
                <Dashed />
                <p className="text-[11px] italic text-neutral-500">Nota: {order.notes}</p>
              </>
            )}

            <Dashed />

            {/* Pie */}
            <div className="flex flex-col items-center gap-1 text-center">
              {qrUrl && (
                <>
                  <QRCodeSVG value={qrUrl} size={76} level="M" />
                  <p className="text-[10.5px] text-neutral-500">
                    {order.source === "qr" ? "Escanea para seguir tu pedido" : R_WEBSITE}
                  </p>
                </>
              )}
              <p className="mt-1 text-[12px] font-bold text-neutral-900">¡Gracias por su preferencia!</p>
              <p className="text-[10.5px] text-neutral-500">
                {doc.fiscal ? "Conserve este comprobante fiscal" : "Este documento no es un comprobante fiscal"}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
