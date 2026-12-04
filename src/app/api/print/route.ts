import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { printKitchen, printReceipt, printTest, processJob, type JobResult } from "@/lib/print/service";

// Impresión en impresoras de red (la hace el servidor).
//   { action: "kitchen", order_id, reprint? }
//   { action: "receipt", order_ids, payment_method?, amount_paid? }
//   { action: "test", printer_id }            (solo administradores)
//   { action: "retry", job_id }
// Solo personal con sesión, y solo sobre su restaurante.
async function staff() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: profile } = await supabase.from("profiles").select("role, restaurant_id").eq("id", user.id).maybeSingle();
  if (!profile) return null;
  return { role: String(profile.role), restaurantId: (profile.restaurant_id as string | null) ?? null };
}

export async function POST(request: NextRequest) {
  const me = await staff();
  if (!me) return NextResponse.json({ error: "Inicia sesión" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? "");
  const db = createAdminClient();
  const isSuper = me.role === "super_admin";

  // El objeto a imprimir debe ser del restaurante de quien lo pide
  async function owns(table: string, ids: string[]) {
    if (isSuper) return true;
    if (!ids.length || !me!.restaurantId) return false;
    const { data } = await db.from(table).select("id, restaurant_id").in("id", ids);
    return (data ?? []).length === ids.length && (data ?? []).every((r) => r.restaurant_id === me!.restaurantId);
  }

  let results: JobResult[] = [];
  if (action === "kitchen") {
    const id = String(body.order_id ?? "");
    if (!(await owns("orders", [id]))) return NextResponse.json({ error: "Orden no encontrada" }, { status: 404 });
    results = await printKitchen(db, id, { reprint: body.reprint === true });
  } else if (action === "receipt") {
    const ids = Array.isArray(body.order_ids) ? body.order_ids.map(String) : [];
    if (!(await owns("orders", ids))) return NextResponse.json({ error: "Orden no encontrada" }, { status: 404 });
    const pm = String(body.payment_method ?? "");
    results = await printReceipt(db, ids, {
      paymentMethod: ["cash", "card", "transfer", "mixed"].includes(pm) ? (pm as "cash") : undefined,
      amountPaid: typeof body.amount_paid === "number" ? body.amount_paid : undefined,
    });
  } else if (action === "test") {
    if (!["admin", "super_admin"].includes(me.role)) return NextResponse.json({ error: "Solo administradores" }, { status: 403 });
    const id = String(body.printer_id ?? "");
    if (!(await owns("printers", [id]))) return NextResponse.json({ error: "Impresora no encontrada" }, { status: 404 });
    results = [await printTest(db, id)];
  } else if (action === "retry") {
    const id = String(body.job_id ?? "");
    if (!(await owns("print_jobs", [id]))) return NextResponse.json({ error: "Trabajo no encontrado" }, { status: 404 });
    results = [await processJob(db, id)];
  } else {
    return NextResponse.json({ error: "Acción desconocida" }, { status: 400 });
  }

  return NextResponse.json({ results, printed: results.filter((r) => r.status === "done").length, failed: results.filter((r) => r.status === "error") });
}
