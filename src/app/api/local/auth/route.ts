import { NextResponse, type NextRequest } from "next/server";
import { signIn, signOut, userFromToken, SESSION_COOKIE } from "@/lib/localdb/auth";
import { sessionCookieOptions } from "@/lib/localdb/server-shim";
import { notLocal, sameOriginGuard } from "@/lib/localdb/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const blocked = notLocal();
  if (blocked) return blocked;
  const user = userFromToken(req.cookies.get(SESSION_COOKIE)?.value);
  return NextResponse.json({ user });
}

export async function POST(req: NextRequest) {
  const blocked = notLocal() ?? sameOriginGuard(req);
  if (blocked) return blocked;
  const body = await req.json().catch(() => ({}));

  if (body.action === "signIn") {
    try {
      const s = signIn(String(body.email ?? ""), String(body.password ?? ""));
      const res = NextResponse.json({ user: s.user });
      res.cookies.set(SESSION_COOKIE, s.token, sessionCookieOptions(s.expiresAt));
      return res;
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message }, { status: 400 });
    }
  }

  if (body.action === "signOut") {
    signOut(req.cookies.get(SESSION_COOKIE)?.value);
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions(new Date(0).toISOString()), maxAge: 0 });
    return res;
  }

  return NextResponse.json({ error: "Acción desconocida" }, { status: 400 });
}
