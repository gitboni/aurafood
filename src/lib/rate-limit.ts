// Límite de frecuencia en memoria (ventana deslizante), para las rutas
// públicas del menú QR. Vive mientras el servidor esté encendido; en la
// nube cada instancia lleva su cuenta (sirve igual para frenar abusos).
type G = typeof globalThis & { __aurafoodRate?: Map<string, number[]> };

/** Devuelve los segundos a esperar si se pasó del límite, o 0 si puede seguir. */
export function rateLimit(key: string, max: number, windowMs: number, now = Date.now()): number {
  const g = globalThis as G;
  const store: Map<string, number[]> = (g.__aurafoodRate ??= new Map<string, number[]>());
  const hits = (store.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= max) {
    store.set(key, hits);
    return Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000));
  }
  hits.push(now);
  store.set(key, hits);
  if (store.size > 10_000) {
    for (const [k, v] of store) if (!v.some((t) => now - t < windowMs)) store.delete(k);
  }
  return 0;
}

/** IP del cliente (detrás de proxy, la primera de x-forwarded-for). */
export function clientIp(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",")[0].trim() || headers.get("x-real-ip") || "local";
}
