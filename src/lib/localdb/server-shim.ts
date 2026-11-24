// ============================================================
// Cliente de servidor para el modo SQLite local (server components,
// server actions, route handlers y proxy). Misma forma que
// supabase-js; ejecuta el motor en el mismo proceso.
// ============================================================

import { QueryBuilder, type DbResult, type QuerySpec } from "./builder";
import type { AuthCtx } from "./policies";
import { TENANT_ID_COOKIE } from "@/lib/tenant";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type CookieAccess = {
  get(name: string): string | undefined;
  set?(name: string, value: string, opts: Record<string, unknown>): void;
};

type Options = { cookies?: CookieAccess; service?: boolean };

// Carga perezosa: así el bundle del modo Supabase nunca abre SQLite.
const engine = () => import("./engine");
const auth = () => import("./auth");

export function createLocalServerClient(opts: Options) {
  async function ctx(): Promise<AuthCtx> {
    const a = await auth();
    if (opts.service) return a.SERVICE_CTX;
    return a.buildCtx(opts.cookies?.get(a.SESSION_COOKIE), opts.cookies?.get(TENANT_ID_COOKIE));
  }

  const exec = async (spec: QuerySpec): Promise<DbResult> => {
    const [e, c] = await Promise.all([engine(), ctx()]);
    return e.execute(c, spec);
  };

  const wrap = async <T>(fn: () => T | Promise<T>) => {
    try {
      return { data: await fn(), error: null };
    } catch (e) {
      return { data: null as any, error: { message: e instanceof Error ? e.message : String(e), name: "AuthApiError", status: 400 } };
    }
  };

  return {
    from: <T = any>(table: string) => new QueryBuilder<T>(table, exec),
    rpc: async (fn: string, args: Record<string, unknown> = {}) => {
      const [e, c] = await Promise.all([engine(), ctx()]);
      return e.rpc(c, fn, args);
    },
    auth: {
      async getUser() {
        const a = await auth();
        const user = a.userFromToken(opts.cookies?.get(a.SESSION_COOKIE));
        return { data: { user }, error: user ? null : { message: "Auth session missing!", name: "AuthSessionMissingError" } };
      },
      async getSession() {
        const a = await auth();
        const user = a.userFromToken(opts.cookies?.get(a.SESSION_COOKIE));
        return { data: { session: user ? { user } : null }, error: null };
      },
      async signInWithPassword(creds: { email: string; password: string }) {
        const a = await auth();
        try {
          const s = a.signIn(creds.email, creds.password);
          opts.cookies?.set?.(a.SESSION_COOKIE, s.token, sessionCookieOptions(s.expiresAt));
          return { data: { user: s.user, session: { user: s.user } }, error: null };
        } catch (e) {
          return { data: { user: null, session: null }, error: { message: (e as Error).message, name: "AuthApiError" } };
        }
      },
      async signOut() {
        const a = await auth();
        a.signOut(opts.cookies?.get(a.SESSION_COOKIE));
        opts.cookies?.set?.(a.SESSION_COOKIE, "", { ...sessionCookieOptions(new Date(0).toISOString()), maxAge: 0 });
        return { error: null };
      },
      admin: {
        createUser: (attrs: { email: string; password: string; user_metadata?: Record<string, unknown>; email_confirm?: boolean }) =>
          wrap(async () => {
            if (!opts.service) throw new Error("auth.admin requiere el cliente admin");
            return { user: (await auth()).createUser(attrs) };
          }),
        listUsers: (p?: { page?: number; perPage?: number }) =>
          wrap(async () => {
            if (!opts.service) throw new Error("auth.admin requiere el cliente admin");
            return { users: (await auth()).listUsers(p?.page ?? 1, p?.perPage ?? 50) };
          }),
        updateUserById: (id: string, attrs: { password?: string; email?: string; user_metadata?: Record<string, unknown> }) =>
          wrap(async () => {
            if (!opts.service) throw new Error("auth.admin requiere el cliente admin");
            return { user: (await auth()).updateUser(id, attrs) };
          }),
        deleteUser: (id: string) =>
          wrap(async () => {
            if (!opts.service) throw new Error("auth.admin requiere el cliente admin");
            (await auth()).deleteUser(id);
            return {};
          }),
      },
    },
    storage: {
      from: (bucket: string) => ({
        getPublicUrl: (path: string) => ({
          data: { publicUrl: `/api/local/storage/${encodeURIComponent(bucket)}/${path.split("/").map((s) => s.replace(/[^a-zA-Z0-9._-]/g, "_")).join("/")}` },
        }),
      }),
    },
  };
}

export function sessionCookieOptions(expiresAt: string) {
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.LOCAL_SECURE_COOKIES === "true",
    expires: new Date(expiresAt),
  };
}

export type LocalServerClient = ReturnType<typeof createLocalServerClient>;
