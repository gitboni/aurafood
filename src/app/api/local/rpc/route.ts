import { NextResponse, type NextRequest } from "next/server";
import { rpc } from "@/lib/localdb/engine";
import { ctxFromRequest, notLocal, sameOriginGuard } from "@/lib/localdb/route-helpers";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const blocked = notLocal() ?? sameOriginGuard(req);
  if (blocked) return blocked;
  const body = await req.json().catch(() => null);
  if (!body || typeof body.fn !== "string") {
    return NextResponse.json({ data: null, error: { message: "RPC inválida" } }, { status: 400 });
  }
  const result = rpc(ctxFromRequest(req), body.fn, body.args ?? {});
  return NextResponse.json(result, { status: result.status || 200 });
}
