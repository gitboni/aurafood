// ============================================================
// Envío a impresoras térmicas de red (solo servidor).
// Protocolo "RAW"/JetDirect: se abre una conexión TCP al puerto 9100
// y se envían los bytes ESC/POS tal cual.
// Funciona cuando el servidor está en la misma red que las impresoras
// (modo local). En la nube (Vercel) no llega a la red del restaurante.
// ============================================================
import net from "node:net";

/** Solo direcciones IPv4 privadas: evita usar el servidor para llegar a otras redes. */
export function isAllowedPrinterHost(host: string): boolean {
  const m = host.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((n) => n > 255)) return false;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a === 127;
}

export function sendToPrinter(host: string, port: number, data: Uint8Array, timeoutMs = 6000): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!isAllowedPrinterHost(host)) {
      reject(new Error("La IP debe ser de la red local (192.168.x.x, 10.x.x.x o 172.16–31.x.x)"));
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      reject(new Error("Puerto no válido"));
      return;
    }
    let settled = false;
    const done = (err?: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };
    const socket = net.createConnection({ host, port });
    socket.setTimeout(timeoutMs);
    socket.on("connect", () => {
      socket.end(Buffer.from(data), () => done());
    });
    socket.on("timeout", () => done(new Error(`La impresora ${host}:${port} no responde (¿apagada o sin red?)`)));
    socket.on("error", (e: NodeJS.ErrnoException) => {
      const msg =
        e.code === "ECONNREFUSED" ? `La impresora ${host}:${port} rechazó la conexión (revisa el puerto)`
          : e.code === "EHOSTUNREACH" || e.code === "ENETUNREACH" ? `No se llega a ${host} (¿está en la misma red?)`
            : e.message;
      done(new Error(msg));
    });
  });
}
