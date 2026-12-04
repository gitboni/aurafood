"use client";

// Impresión USB directa desde el navegador (WebUSB). Es el modo antiguo:
// solo Chrome/Edge y solo si Windows no tiene el driver de la impresora.
// Lo recomendado son las impresoras de red (Panel → Impresoras), que
// imprime el servidor. Los tickets salen de lib/print/tickets.ts.
import { Order, Settings } from "@/lib/types";
import { buildKitchenTicket as kitchen, buildReceiptTicket } from "@/lib/print/tickets";

export function buildReceiptEscPos(
  order: Order,
  settings: Settings,
  paymentMethod?: "cash" | "card" | "transfer" | "mixed",
  amountPaid?: number,
  ncfExpires?: string | null
): Uint8Array {
  return buildReceiptTicket(order, settings, { paper: 58, paymentMethod, amountPaid, ncfExpires });
}

export function buildKitchenTicket(order: Order): Uint8Array {
  return kitchen(order, { paper: 58 });
}

// Auto-print to an ALREADY-AUTHORIZED USB printer (no user gesture needed).
// Returns true if printed, false if no paired device / failed.
export async function autoPrintEscPos(payload: Uint8Array): Promise<boolean> {
  const nav = typeof navigator !== "undefined"
    ? (navigator as Navigator & { usb?: { getDevices: () => Promise<unknown[]> } }) : null;
  if (!nav?.usb) return false;
  try {
    const devices = await nav.usb.getDevices() as {
      open: () => Promise<void>;
      selectConfiguration: (n: number) => Promise<void>;
      claimInterface: (n: number) => Promise<void>;
      configuration: { interfaces: { interfaceNumber: number; alternate: { endpoints: { direction: string; endpointNumber: number }[] } }[] } | null;
      transferOut: (n: number, data: Uint8Array) => Promise<unknown>;
      close: () => Promise<void>;
    }[];
    if (!devices || devices.length === 0) return false;
    const device = devices[0];
    await device.open();
    if (!device.configuration) await device.selectConfiguration(1);
    const iface = device.configuration!.interfaces[0];
    await device.claimInterface(iface.interfaceNumber);
    const ep = iface.alternate.endpoints.find((e) => e.direction === "out");
    if (!ep) throw new Error("no OUT endpoint");
    await device.transferOut(ep.endpointNumber, payload);
    await device.close();
    return true;
  } catch {
    return false;
  }
}

// Pair a printer once (requires user gesture) so auto-print can use it later.
export async function pairPrinter(): Promise<boolean> {
  const nav = typeof navigator !== "undefined"
    ? (navigator as Navigator & { usb?: { requestDevice: (opts: object) => Promise<unknown> } }) : null;
  if (!nav?.usb) return false;
  try {
    await nav.usb.requestDevice({ filters: [{ classCode: 7 }] });
    return true;
  } catch {
    return false;
  }
}

// Try Web USB → fallback to download .bin
export async function printEscPos(payload: Uint8Array, filename = "ticket.bin"): Promise<"web-usb" | "download"> {
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { usb?: { requestDevice: (opts: object) => Promise<unknown> } }) : null;
  if (nav?.usb) {
    try {
      // Many thermal printers identify as USB class 7 (printer)
      const device = await nav.usb.requestDevice({ filters: [{ classCode: 7 }] }) as {
        open: () => Promise<void>;
        selectConfiguration: (n: number) => Promise<void>;
        claimInterface: (n: number) => Promise<void>;
        configuration: { interfaces: { interfaceNumber: number; alternate: { endpoints: { direction: string; endpointNumber: number }[] } }[] };
        transferOut: (n: number, data: Uint8Array) => Promise<unknown>;
        close: () => Promise<void>;
      };
      await device.open();
      if (!device.configuration) await device.selectConfiguration(1);
      const iface = device.configuration.interfaces[0];
      await device.claimInterface(iface.interfaceNumber);
      const ep = iface.alternate.endpoints.find((e) => e.direction === "out");
      if (!ep) throw new Error("no OUT endpoint");
      await device.transferOut(ep.endpointNumber, payload);
      await device.close();
      return "web-usb";
    } catch {
      // fall through to download
    }
  }
  // Download as .bin so the user can pipe to printer
  const blob = new Blob([new Uint8Array(payload)], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
  return "download";
}
