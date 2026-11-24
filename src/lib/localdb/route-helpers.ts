// Helpers comunes para las rutas /api/local/* (solo servidor).
import { NextResponse, type NextRequest } from "next/server";
import { isLocalDb } from "./mode";
import { buildCtx, SESSION_COOKIE } from "./auth";
import { TENANT_ID_COOKIE } from "@/lib/tenant";
import type { AuthCtx } from "./policies";

export function notLocal(): NextResponse | null {
  return isLocalDb ? null : NextResponse.json({ error: "Modo local desactivado" }, { status: 404 });
}

/** Bloquea POST cross-site: exige JSON (obliga a preflight CORS) o mismo origen. */
export function sameOriginGuard(req: NextRequest, allowMultipart = false): NextResponse | null {
  const ct = req.headers.get("content-type") ?? "";
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.get("host")) {
        return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
      }
    } catch {
      return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
    }
  }
  if (!ct.includes("application/json") && !(allowMultipart && ct.includes("multipart/form-data"))) {
    return NextResponse.json({ error: "Content-Type no permitido" }, { status: 415 });
  }
  return null;
}

export function ctxFromRequest(req: NextRequest): AuthCtx {
  return buildCtx(req.cookies.get(SESSION_COOKIE)?.value, req.cookies.get(TENANT_ID_COOKIE)?.value);
}
