// Realtime local por Server-Sent Events: sustituye a
// supabase.channel().on("postgres_changes", ...).
import type { NextRequest } from "next/server";
import { onChange } from "@/lib/localdb/events";
import { rowMatches } from "@/lib/localdb/engine";
import { redact, scopeFor } from "@/lib/localdb/policies";
import { ctxFromRequest, notLocal } from "@/lib/localdb/route-helpers";
import type { Filter } from "@/lib/localdb/builder";

export const dynamic = "force-dynamic";

/** "restaurant_id=eq.abc" → { col, op, value } */
function parseFilter(f: string | null): Filter | null {
  if (!f) return null;
  const m = f.match(/^([a-z_][a-z0-9_]*)=(eq|neq|gt|gte|lt|lte)\.(.*)$/i);
  return m ? { col: m[1], op: m[2] as Filter["op"], value: decodeURIComponent(m[3]) } : null;
}

export async function GET(req: NextRequest) {
  const blocked = notLocal();
  if (blocked) return blocked;

  const sp = req.nextUrl.searchParams;
  const table = sp.get("table") ?? "";
  const event = (sp.get("event") ?? "*").toUpperCase();
  const userFilter = parseFilter(sp.get("filter"));
  const ctx = ctxFromRequest(req);
  const scope = scopeFor(ctx, table, "select");
  if (scope.deny) return new Response("forbidden", { status: 403 });

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream({
    start(controller) {
      const send = (s: string) => {
        try { controller.enqueue(encoder.encode(s)); } catch { cleanup(); }
      };
      send(`: conectado\n\n`);
      const off = onChange((ev) => {
        if (ev.table !== table) return;
        if (event !== "*" && ev.type !== event) return;
        const row = ev.new ?? ev.old;
        if (!row) return;
        try {
          const filters = userFilter ? [userFilter, ...scope.filters] : scope.filters;
          if (!rowMatches(table, row, filters)) return;
        } catch {
          return;
        }
        const payload = {
          schema: "public",
          table,
          eventType: ev.type,
          commit_timestamp: new Date().toISOString(),
          new: ev.new ? redact(ctx, table, ev.new) : {},
          old: ev.old ? redact(ctx, table, ev.old) : {},
          errors: null,
        };
        send(`data: ${JSON.stringify(payload)}\n\n`);
      });
      const ping = setInterval(() => send(`: ping\n\n`), 25_000);
      cleanup = () => { off(); clearInterval(ping); };
      req.signal.addEventListener("abort", () => {
        cleanup();
        try { controller.close(); } catch { /* ya cerrado */ }
      });
    },
    cancel() { cleanup(); },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
