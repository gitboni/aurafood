// ============================================================
// Cliente de navegador para el modo SQLite local. Expone la misma
// forma que supabase-js (from, rpc, auth, channel, storage) pero
// habla con las rutas /api/local/*.
// ============================================================

import { QueryBuilder, type DbResult, type QuerySpec } from "./builder";

/* eslint-disable @typescript-eslint/no-explicit-any */

async function post(url: string, body: unknown): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  return res.json();
}

const exec = (spec: QuerySpec): Promise<DbResult> => post("/api/local/query", spec);

type ChangeOpts = { event: "*" | "INSERT" | "UPDATE" | "DELETE"; schema?: string; table: string; filter?: string };

class LocalChannel {
  private subs: { opts: ChangeOpts; cb: (payload: any) => void }[] = [];
  private sources: EventSource[] = [];
  constructor(public readonly topic: string) {}

  on(_type: string, opts: ChangeOpts, cb: (payload: any) => void): this {
    this.subs.push({ opts, cb });
    return this;
  }

  subscribe(status?: (s: string, err?: Error) => void): this {
    if (typeof window === "undefined") return this;
    for (const { opts, cb } of this.subs) {
      const qs = new URLSearchParams({ table: opts.table, event: opts.event ?? "*" });
      if (opts.filter) qs.set("filter", opts.filter);
      const es = new EventSource(`/api/local/realtime?${qs}`);
      es.onmessage = (e) => {
        try { cb(JSON.parse(e.data)); } catch { /* evento malformado */ }
      };
      es.onopen = () => status?.("SUBSCRIBED");
      es.onerror = () => status?.("CHANNEL_ERROR");
      this.sources.push(es);
    }
    return this;
  }

  unsubscribe(): Promise<"ok"> {
    this.sources.forEach((s) => s.close());
    this.sources = [];
    return Promise.resolve("ok");
  }
}

function storageBucket(bucket: string) {
  const base = `/api/local/storage/${encodeURIComponent(bucket)}`;
  // Mismo saneado que hace el servidor al guardar, para que la URL pública coincida
  const encPath = (p: string) => p.split("/").map((s) => s.replace(/[^a-zA-Z0-9._-]/g, "_")).join("/");
  return {
    async upload(path: string, file: Blob, opts?: { upsert?: boolean; contentType?: string }) {
      const fd = new FormData();
      fd.append("file", file);
      if (opts?.upsert) fd.append("upsert", "true");
      const res = await fetch(`${base}/${encPath(path)}`, { method: "POST", body: fd, credentials: "same-origin" });
      const json = await res.json().catch(() => ({ error: { message: "Error de subida" } }));
      return res.ok ? { data: { path, fullPath: `${bucket}/${path}` }, error: null } : { data: null, error: json.error };
    },
    getPublicUrl(path: string) {
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      return { data: { publicUrl: `${origin}${base}/${encPath(path)}` } };
    },
  };
}

export function createLocalBrowserClient() {
  return {
    from: <T = any>(table: string) => new QueryBuilder<T>(table, exec),
    rpc: (fn: string, args: Record<string, unknown> = {}) =>
      post("/api/local/rpc", { fn, args }) as Promise<DbResult>,
    auth: {
      async getUser() {
        const r = await fetch("/api/local/auth", { credentials: "same-origin" }).then((x) => x.json());
        return { data: { user: r.user ?? null }, error: r.user ? null : { message: "Auth session missing!", name: "AuthSessionMissingError" } };
      },
      async getSession() {
        const r = await fetch("/api/local/auth", { credentials: "same-origin" }).then((x) => x.json());
        return { data: { session: r.user ? { user: r.user } : null }, error: null };
      },
      async signInWithPassword(creds: { email: string; password: string }) {
        const r = await post("/api/local/auth", { action: "signIn", ...creds });
        if (r.error) return { data: { user: null, session: null }, error: { message: r.error, name: "AuthApiError" } };
        return { data: { user: r.user, session: { user: r.user } }, error: null };
      },
      async signOut() {
        await post("/api/local/auth", { action: "signOut" });
        return { error: null };
      },
      onAuthStateChange() {
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
    channel: (topic: string) => new LocalChannel(topic),
    removeChannel: (ch: LocalChannel) => ch.unsubscribe(),
    storage: { from: storageBucket },
  };
}

export type LocalBrowserClient = ReturnType<typeof createLocalBrowserClient>;
