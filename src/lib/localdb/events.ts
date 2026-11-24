// Bus de eventos en memoria para el "realtime" local (SSE).
import { EventEmitter } from "node:events";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type ChangeEvent = {
  table: string;
  type: "INSERT" | "UPDATE" | "DELETE";
  new: Record<string, any> | null;
  old: Record<string, any> | null;
};

const g = globalThis as unknown as { __aurafoodBus?: EventEmitter };
const bus = g.__aurafoodBus ?? (g.__aurafoodBus = new EventEmitter());
bus.setMaxListeners(0);

export function emitChange(ev: ChangeEvent) {
  bus.emit("change", ev);
}

export function onChange(fn: (ev: ChangeEvent) => void): () => void {
  bus.on("change", fn);
  return () => bus.off("change", fn);
}
