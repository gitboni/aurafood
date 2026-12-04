// Fechas en la zona horaria del restaurante, para código de servidor.
// En Vercel el servidor corre en UTC: usar setHours() o toLocale*() sin
// zona da el día y la hora de Londres, no los de República Dominicana.

export const DEFAULT_TZ = process.env.APP_TIMEZONE || "America/Santo_Domingo";

/** Devuelve tz si es una zona IANA válida; si no, la predeterminada. */
export function safeTz(tz: string | null | undefined): string {
  if (!tz) return DEFAULT_TZ;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return DEFAULT_TZ;
  }
}

/** "YYYY-MM-DD" del instante dado en la zona tz. */
export function dayKeyInTz(d: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** Minutos que la zona tz va por delante de UTC en ese instante (RD: -240). */
function offsetMinutes(d: Date, tz: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(d).map((p) => [p.type, p.value])
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60000);
}

/** Instante UTC de las 00:00 locales de un día "YYYY-MM-DD" en tz. */
function localMidnight(key: string, tz: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  // Dos pasadas para acertar también en los días con cambio de horario
  let t = guess - offsetMinutes(new Date(guess), tz) * 60000;
  t = guess - offsetMinutes(new Date(t), tz) * 60000;
  return new Date(t);
}

/** Inicio (incluido) y fin (incluido, al milisegundo) del día local en ISO. */
export function dayBoundsInTz(key: string, tz: string): { startISO: string; endISO: string } {
  const start = localMidnight(key, tz);
  const [y, m, d] = key.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  const end = new Date(localMidnight(next, tz).getTime() - 1);
  return { startISO: start.toISOString(), endISO: end.toISOString() };
}
