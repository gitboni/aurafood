// Cobro de una orden, separado de su estado de cocina
// (pending → preparing → ready → delivered).
//   • Las órdenes del POS se cobran al crearlas.
//   • Los pedidos QR quedan "por cobrar" hasta que caja los factura.
// Se considera cobrada si tiene paid_at, o si es de antes de que existiera
// paid_at y ya tenía turno de caja (shift_id).

export type PayableOrder = {
  id: string;
  status: string;
  source?: string | null;
  paid_at?: string | null;
  shift_id?: string | null;
  invoice_order_id?: string | null;
};

export function isPaid(o: PayableOrder): boolean {
  return !!o.paid_at || !!o.shift_id || (o.source != null && o.source !== "qr");
}

/** Pedido QR que caja todavía tiene que cobrar. */
export function isPendingCharge(o: PayableOrder): boolean {
  return o.status !== "cancelled" && !isPaid(o);
}

/** Órdenes que se facturaron juntas con `o` (incluida ella), para reimprimir. */
export function invoiceGroup<T extends PayableOrder>(o: T, all: T[]): T[] {
  const head = o.invoice_order_id ?? o.id;
  const group = all.filter((x) => x.id === head || x.invoice_order_id === head);
  return group.length ? group : [o];
}

/**
 * Estado de cocina tras cobrar: si ya estaba "Listo" (servido o por recoger),
 * pasa a "Entregado"; si cocina aún lo prepara, no se toca.
 */
export function statusAfterCharge(status: string): string {
  return status === "ready" ? "delivered" : status;
}
