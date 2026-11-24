// Storage local: sustituye a supabase.storage (buckets "products" y "branding").
// Archivos en data/storage/<bucket>/<ruta>. Lectura pública, escritura solo admin.
import { NextResponse, type NextRequest } from "next/server";
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "@/lib/localdb/db";
import { ctxFromRequest, notLocal, sameOriginGuard } from "@/lib/localdb/route-helpers";

export const dynamic = "force-dynamic";

const BUCKETS = new Set(["products", "branding"]);
const MAX_BYTES = 5 * 1024 * 1024;
const TYPES: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".gif": "image/gif", ".ico": "image/x-icon", ".avif": "image/avif",
};

type Params = { params: Promise<{ bucket: string; path: string[] }> };

function resolveSafe(bucket: string, parts: string[]): string | null {
  if (!BUCKETS.has(bucket)) return null;
  const root = path.join(dataDir(), "storage", bucket);
  const rel = parts.map((p) => p.replace(/[^a-zA-Z0-9._-]/g, "_")).join("/");
  const full = path.resolve(root, rel);
  return full.startsWith(root + path.sep) ? full : null;
}

export async function GET(_req: NextRequest, { params }: Params) {
  const blocked = notLocal();
  if (blocked) return blocked;
  const { bucket, path: parts } = await params;
  const file = resolveSafe(bucket, parts);
  if (!file || !fs.existsSync(file)) return new NextResponse("Not found", { status: 404 });
  const type = TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
  return new NextResponse(fs.readFileSync(file), {
    headers: { "Content-Type": type, "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" },
  });
}

export async function POST(req: NextRequest, { params }: Params) {
  const blocked = notLocal() ?? sameOriginGuard(req, true);
  if (blocked) return blocked;
  const ctx = ctxFromRequest(req);
  const role = ctx.profile?.role;
  if (ctx.kind !== "user" || (role !== "admin" && role !== "super_admin")) {
    return NextResponse.json({ error: { message: "Solo un administrador puede subir archivos" } }, { status: 403 });
  }
  const { bucket, path: parts } = await params;
  const file = resolveSafe(bucket, parts);
  if (!file) return NextResponse.json({ error: { message: "Ruta inválida" } }, { status: 400 });
  if (!TYPES[path.extname(file).toLowerCase()]) {
    return NextResponse.json({ error: { message: "Solo se permiten imágenes" } }, { status: 400 });
  }

  const form = await req.formData();
  const blob = form.get("file");
  if (!(blob instanceof Blob)) return NextResponse.json({ error: { message: "Falta el archivo" } }, { status: 400 });
  if (blob.size > MAX_BYTES) return NextResponse.json({ error: { message: "Archivo demasiado grande (máx. 5 MB)" } }, { status: 413 });
  if (fs.existsSync(file) && form.get("upsert") !== "true") {
    return NextResponse.json({ error: { message: "The resource already exists" } }, { status: 409 });
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(await blob.arrayBuffer()));
  return NextResponse.json({ path: parts.join("/") });
}
