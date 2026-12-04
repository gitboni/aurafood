import { createHmac, timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST(request: NextRequest) {
  const rawBody = await request.text();

  const webhookSecret = process.env.MERCADOPAGO_WEBHOOK_SECRET;
  // Seguridad: sin secreto no se aceptan webhooks (antes se aceptaban sin firmar,
  // y cualquiera podía marcar órdenes como pagadas).
  if (!webhookSecret) {
    return NextResponse.json({ error: "Webhook no configurado" }, { status: 503 });
  }
  {
    const signature = request.headers.get("x-signature") ?? "";
    const requestId = request.headers.get("x-request-id") ?? "";
    const ts = signature.split(",").find((p) => p.startsWith("ts="))?.split("=")[1];
    const v1 = signature.split(",").find((p) => p.startsWith("v1="))?.split("=")[1];

    if (!ts || !v1) {
      return NextResponse.json({ error: "Missing signature" }, { status: 401 });
    }

    let parsedId = "";
    try {
      parsedId = JSON.parse(rawBody)?.data?.id ?? "";
    } catch {
      return NextResponse.json({ error: "Invalid body" }, { status: 400 });
    }

    const manifest = `id:${parsedId};request-id:${requestId};ts:${ts};`;
    const expected = createHmac("sha256", webhookSecret).update(manifest).digest("hex");

    const a = Buffer.from(expected, "hex");
    const b = Buffer.from(v1, "hex");
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }
  }

  let body: { type?: string; data?: { id?: string } };
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (body.type === "payment" && body.data?.id) {
    const supabase = createAdminClient();

    const accessToken = process.env.MERCADOPAGO_ACCESS_TOKEN;
    if (!accessToken) return NextResponse.json({ ok: true });

    const paymentRes = await fetch(
      `https://api.mercadopago.com/v1/payments/${body.data.id}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const payment = await paymentRes.json();

    if (payment.status === "approved" && payment.external_reference) {
      await supabase
        .from("orders")
        // Pagado en línea: queda cobrado (caja ya no lo ve "por cobrar").
        // No tiene turno de caja: el dinero entra por MercadoPago, no por la gaveta.
        .update({ paid_at: new Date().toISOString(), payment_method: "card" })
        .eq("id", payment.external_reference)
        .is("paid_at", null);
    }
  }

  return NextResponse.json({ ok: true });
}
