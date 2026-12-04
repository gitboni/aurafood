import { NextRequest, NextResponse } from "next/server";
import { MercadoPagoConfig, Preference } from "mercadopago";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST(request: NextRequest) {
  const accessToken = process.env.MERCADOPAGO_ACCESS_TOKEN;
  if (!accessToken) {
    return NextResponse.json(
      { error: "MercadoPago no está configurado. Agrega MERCADOPAGO_ACCESS_TOKEN en las variables de entorno." },
      { status: 500 }
    );
  }

  const client = new MercadoPagoConfig({ accessToken });
  const preference = new Preference(client);

  // Antes se cobraban los nombres y precios que enviaba el navegador.
  // Ahora se leen de la orden guardada (precios calculados en el servidor).
  const body = (await request.json().catch(() => ({}))) as { orderId?: string };
  const orderId = typeof body.orderId === "string" ? body.orderId : "";
  if (!orderId) return NextResponse.json({ error: "Falta orderId" }, { status: 400 });

  const supabase = createAdminClient();
  const { data: order } = await supabase
    .from("orders")
    .select("id, order_number, status, source, tip")
    .eq("id", orderId)
    .maybeSingle();
  if (!order || order.source !== "qr" || order.status !== "pending") {
    return NextResponse.json({ error: "Orden no disponible para pago" }, { status: 404 });
  }
  const { data: lines } = await supabase
    .from("order_items")
    .select("product_name, quantity, unit_price")
    .eq("order_id", orderId);
  const items = (lines ?? []).map((l) => ({ title: String(l.product_name), quantity: Number(l.quantity), unit_price: Number(l.unit_price) }));
  if (Number(order.tip) > 0) items.push({ title: "Propina", quantity: 1, unit_price: Number(order.tip) });
  if (!items.length) return NextResponse.json({ error: "La orden no tiene productos" }, { status: 400 });
  const orderNumber = order.order_number;

  try {
    const result = await preference.create({
      body: {
        items: items.map((item, idx) => ({
          id: String(idx + 1),
          ...item,
          currency_id: "MXN",
        })),
        external_reference: orderId,
        notification_url: `${process.env.NEXT_PUBLIC_APP_URL || ""}/api/payments/webhook`,
        back_urls: {
          success: `${process.env.NEXT_PUBLIC_APP_URL || ""}/menu/order/${orderId}`,
          failure: `${process.env.NEXT_PUBLIC_APP_URL || ""}/menu`,
        },
        auto_return: "approved",
        statement_descriptor: "AURAFOOD",
        metadata: { order_number: orderNumber },
      },
    });

    return NextResponse.json({ init_point: result.init_point });
  } catch (error) {
    console.error("MercadoPago error:", error);
    return NextResponse.json({ error: "Error al crear preferencia de pago" }, { status: 500 });
  }
}
