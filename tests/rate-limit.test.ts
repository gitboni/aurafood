import assert from "node:assert/strict";
import test from "node:test";
import { rateLimit } from "../src/lib/rate-limit.ts";

test("deja pasar hasta el máximo y luego pide esperar", () => {
  const t0 = 1_000_000;
  for (let i = 0; i < 3; i++) assert.equal(rateLimit("k1", 3, 60_000, t0 + i), 0);
  const wait = rateLimit("k1", 3, 60_000, t0 + 10);
  assert.ok(wait > 0 && wait <= 60);
  // pasada la ventana vuelve a dejar
  assert.equal(rateLimit("k1", 3, 60_000, t0 + 61_000), 0);
});

test("cada clave lleva su propia cuenta", () => {
  assert.equal(rateLimit("a", 1, 60_000, 5), 0);
  assert.equal(rateLimit("b", 1, 60_000, 5), 0);
  assert.ok(rateLimit("a", 1, 60_000, 6) > 0);
});
