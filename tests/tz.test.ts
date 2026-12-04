import assert from "node:assert/strict";
import test from "node:test";
import { dayBoundsInTz, dayKeyInTz, safeTz } from "../src/lib/tz.ts";

test("las 21:00 en RD siguen siendo el mismo día (servidor en UTC)", () => {
  // 27/11 21:00 en RD = 28/11 01:00 UTC
  assert.equal(dayKeyInTz(new Date("2026-11-28T01:00:00Z"), "America/Santo_Domingo"), "2026-11-27");
});

test("límites del día local en RD (UTC-4)", () => {
  assert.deepEqual(dayBoundsInTz("2026-11-27", "America/Santo_Domingo"), {
    startISO: "2026-11-27T04:00:00.000Z",
    endISO: "2026-11-28T03:59:59.999Z",
  });
});

test("día con cambio de horario (Nueva York, 1/11/2026 dura 25 h)", () => {
  assert.deepEqual(dayBoundsInTz("2026-11-01", "America/New_York"), {
    startISO: "2026-11-01T04:00:00.000Z",
    endISO: "2026-11-02T04:59:59.999Z",
  });
});

test("zona inválida cae en la predeterminada", () => {
  assert.equal(safeTz("Marte/Olympus"), "America/Santo_Domingo");
  assert.equal(safeTz("America/Mexico_City"), "America/Mexico_City");
});
