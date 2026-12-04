import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { dayBoundsInTz, dayKeyInTz, safeTz } from "@/lib/tz";

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const url = new URL(request.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  // Día y horas en la zona del restaurante (el navegador la envía), no la del
  // servidor: en Vercel es UTC y a partir de las 20:00 en RD "hoy" era mañana.
  const tz = safeTz(url.searchParams.get("tz"));
  const dateParam = url.searchParams.get("date");
  const date = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : dayKeyInTz(new Date(), tz);
  const format = url.searchParams.get("format") || "csv";
  const restaurantId = url.searchParams.get("restaurant_id");

  let startISO: string, endISO: string;
  if (from && to && !isNaN(Date.parse(from)) && !isNaN(Date.parse(to))) {
    startISO = new Date(from).toISOString();
    endISO = new Date(to).toISOString();
  } else {
    ({ startISO, endISO } = dayBoundsInTz(date, tz));
  }

  // Multi-tenant: filtrar por restaurant_id si se provee.
  // Sin esto, un super_admin (que bypasa RLS) exportaría órdenes de
  // TODOS los tenants. Para un admin normal la RLS ya lo limita, pero
  // pasarlo explícito es defense-in-depth.
  let ordersQuery = supabase
    .from("orders")
    .select("*, order_items(*)")
    .gte("created_at", startISO)
    .lte("created_at", endISO);
  if (restaurantId) {
    ordersQuery = ordersQuery.eq("restaurant_id", restaurantId);
  }
  const { data: orders } = await ordersQuery.order("created_at", { ascending: false });

  if (!orders || orders.length === 0) {
    return NextResponse.json({ error: "No hay órdenes para este rango" }, { status: 404 });
  }

  const filenameTag = from
    ? `${dayKeyInTz(new Date(startISO), tz)}_${dayKeyInTz(new Date(endISO), tz)}`
    : date;

  if (format === "csv") {
    const headers = ["Orden", "Fecha", "Hora", "Cliente", "Mesa", "Origen", "Estado", "Subtotal", "Descuento", "Propina", "Total", "Método Pago", "Productos"];
    const rows = orders.map((o) => [
      o.order_number,
      dayKeyInTz(new Date(o.created_at), tz),
      new Date(o.created_at).toLocaleTimeString("es-DO", { hour: "2-digit", minute: "2-digit", timeZone: tz }),
      o.customer_name || "",
      o.customer_table || "",
      o.source === "qr" ? "QR" : "POS",
      o.status,
      o.subtotal || o.total,
      o.discount_amount || 0,
      o.tip || 0,
      o.total,
      o.payment_method || "cash",
      (o.order_items || []).map((i: { quantity: number; product_name: string }) => `${i.quantity}x ${i.product_name}`).join(" | "),
    ]);

    // Comillas escapadas y sin fórmulas: un nombre como =HYPERLINK(...) no se ejecuta en Excel
    const cell = (v: unknown) => {
      let s = String(v ?? "");
      if (/^[=+\-@\t\r]/.test(s) && isNaN(Number(s))) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    // BOM para que Excel lea bien los acentos
    const csv = "﻿" + [headers.join(","), ...rows.map((r) => r.map(cell).join(","))].join("\n");

    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename=aurafood-reporte-${filenameTag}.csv`,
      },
    });
  }

  return NextResponse.json({ orders });
}
