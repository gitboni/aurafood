import { NextResponse, type NextRequest } from "next/server";
import { execute } from "@/lib/localdb/engine";
import { ctxFromRequest, notLocal, sameOriginGuard } from "@/lib/localdb/route-helpers";
import type { QuerySpec } from "@/lib/localdb/builder";

export const dynamic = "force-dynamic";

const ACTIONS = new Set(["select", "insert", "update", "upsert", "delete"]);

export async function POST(req: NextRequest) {
  const blocked = notLocal() ?? sameOriginGuard(req);
  if (blocked) return blocked;

  let spec: QuerySpec;
  try {
    spec = await req.json();
  } catch {
    return NextResponse.json({ data: null, error: { message: "JSON inválido" } }, { status: 400 });
  }
  if (!spec || typeof spec.table !== "string" || !ACTIONS.has(spec.action) || !Array.isArray(spec.filters) || !Array.isArray(spec.order)) {
    return NextResponse.json({ data: null, error: { message: "Consulta inválida" } }, { status: 400 });
  }
  // Los operadores internos de políticas (or/insql/raw) nunca pueden venir del cliente
  const allowedOps = new Set(["eq", "neq", "gt", "gte", "lt", "lte", "in", "is", "like", "ilike"]);
  if (spec.filters.some((f) => !f || typeof f.col !== "string" || !allowedOps.has(f.op))) {
    return NextResponse.json({ data: null, error: { message: "Filtro no permitido" } }, { status: 400 });
  }

  const result = execute(ctxFromRequest(req), spec);
  if (result.error && process.env.NODE_ENV !== "production" && result.error.code !== "PGRST116") {
    console.warn(`[localdb] ${spec.action} ${spec.table}: ${result.error.message}`);
  }
  return NextResponse.json(result, { status: result.status || 200 });
}
