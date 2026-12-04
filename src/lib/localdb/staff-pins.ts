// ============================================================
// Códigos de cajero (PIN) — solo servidor.
// Se guardan cifrados (scrypt) en `staff_pins`, tabla privada a la
// que la API genérica no da acceso. Se gestionan solo por RPC.
// Equivale a las funciones SQL de supabase-cashier-pins.sql.
// ============================================================

import { db, nowIso } from "./db";
import { hashPassword, verifyPassword } from "./password";
import { okResult, type DbResult } from "./builder";
import { DbFailure } from "./errors";
import type { AuthCtx } from "./policies";

const PIN_RE = /^\d{4,6}$/;

function tenantGuard(ctx: AuthCtx, restaurantId: string) {
  if (ctx.kind === "anon") throw new DbFailure("Inicia sesión", "42501", 403);
  if (ctx.kind === "user" && ctx.profile?.role !== "super_admin" && ctx.tenantId !== restaurantId) {
    throw new DbFailure("Sin permiso en este restaurante", "42501", 403);
  }
}

/** Asigna (o borra con p_pin = null) el código de un usuario. Solo administradores. */
export function setStaffPin(ctx: AuthCtx, args: Record<string, unknown>): DbResult {
  const userId = String(args.p_user_id ?? "");
  const pin = args.p_pin == null ? null : String(args.p_pin);
  const prof = db().prepare(`SELECT restaurant_id FROM profiles WHERE id = ?`).get(userId);
  if (!prof) throw new DbFailure("Usuario no encontrado", "P0002", 404);
  const restaurantId = String(prof.restaurant_id ?? "");
  tenantGuard(ctx, restaurantId);
  if (ctx.kind === "user" && !["admin", "super_admin"].includes(ctx.profile?.role ?? "")) {
    throw new DbFailure("Solo un administrador puede asignar códigos", "42501", 403);
  }

  if (pin === null) {
    db().prepare(`DELETE FROM staff_pins WHERE user_id = ?`).run(userId);
    return okResult(true);
  }
  if (!PIN_RE.test(pin)) throw new DbFailure("El código debe tener de 4 a 6 dígitos", "22023", 400);

  // Debe ser único en el restaurante: se identifica al cajero solo por el código
  const others = db().prepare(`SELECT user_id, pin_hash FROM staff_pins WHERE restaurant_id = ? AND user_id <> ?`).all(restaurantId, userId);
  if (others.some((o) => verifyPassword(pin, String(o.pin_hash)))) {
    throw new DbFailure("Ese código ya lo usa otra persona", "23505", 409);
  }
  db().prepare(
    `INSERT INTO staff_pins (user_id, restaurant_id, pin_hash, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET pin_hash = excluded.pin_hash, updated_at = excluded.updated_at`
  ).run(userId, restaurantId, hashPassword(pin), nowIso());
  return okResult(true);
}

/** Usuarios del restaurante que ya tienen código (sin revelar nada más). */
export function staffPinStatus(ctx: AuthCtx, args: Record<string, unknown>): DbResult {
  const restaurantId = String(args.p_restaurant_id ?? "");
  tenantGuard(ctx, restaurantId);
  const rows = db().prepare(`SELECT user_id FROM staff_pins WHERE restaurant_id = ?`).all(restaurantId);
  return okResult(rows.map((r) => String(r.user_id)));
}

// Límite de intentos por restaurante: 5 fallos → 1 minuto de espera
const failures = new Map<string, { n: number; until: number }>();

function checkLock(key: string) {
  const lock = failures.get(key);
  if (lock && lock.n >= 5 && Date.now() < lock.until) {
    throw new DbFailure("Demasiados intentos. Espera un minuto.", "P0001", 429);
  }
}
function countFailure(key: string) {
  const cur = failures.get(key);
  failures.set(key, { n: (cur && Date.now() < cur.until ? cur.n : 0) + 1, until: Date.now() + 60_000 });
}

// ── PIN del gerente (uno por restaurante, en manager_pins) ──

/** Asigna o borra (p_pin = null) el PIN del gerente. Solo administradores. */
export function setManagerPin(ctx: AuthCtx, args: Record<string, unknown>): DbResult {
  const restaurantId = String(args.p_restaurant_id ?? "");
  const pin = args.p_pin == null || args.p_pin === "" ? null : String(args.p_pin);
  tenantGuard(ctx, restaurantId);
  if (ctx.kind === "user" && !["admin", "super_admin"].includes(ctx.profile?.role ?? "")) {
    throw new DbFailure("Solo un administrador puede cambiar el PIN", "42501", 403);
  }
  if (pin === null) {
    db().prepare(`DELETE FROM manager_pins WHERE restaurant_id = ?`).run(restaurantId);
    return okResult(true);
  }
  if (!PIN_RE.test(pin)) throw new DbFailure("El PIN debe tener de 4 a 6 dígitos", "22023", 400);
  db().prepare(
    `INSERT INTO manager_pins (restaurant_id, pin_hash, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(restaurant_id) DO UPDATE SET pin_hash = excluded.pin_hash, updated_at = excluded.updated_at`
  ).run(restaurantId, hashPassword(pin), nowIso());
  return okResult(true);
}

/** ¿Tiene el restaurante PIN de gerente? */
export function managerPinStatus(ctx: AuthCtx, args: Record<string, unknown>): DbResult {
  const restaurantId = String(args.p_restaurant_id ?? "");
  tenantGuard(ctx, restaurantId);
  return okResult(!!db().prepare(`SELECT 1 AS ok FROM manager_pins WHERE restaurant_id = ?`).get(restaurantId));
}

/** Comprueba el PIN del gerente. Devuelve { configured, ok }. */
export function verifyManagerPin(ctx: AuthCtx, args: Record<string, unknown>): DbResult {
  const restaurantId = String(args.p_restaurant_id ?? "");
  const pin = String(args.p_pin ?? "");
  tenantGuard(ctx, restaurantId);
  const key = `mgr:${restaurantId}`;
  checkLock(key);
  const row = db().prepare(`SELECT pin_hash FROM manager_pins WHERE restaurant_id = ?`).get(restaurantId);
  if (!row) return okResult({ configured: false, ok: false });
  if (PIN_RE.test(pin) && verifyPassword(pin, String(row.pin_hash))) {
    failures.delete(key);
    return okResult({ configured: true, ok: true });
  }
  countFailure(key);
  return okResult({ configured: true, ok: false });
}

/** Identifica al cajero por su código. Devuelve { user_id, display_name, role }. */
export function verifyStaffPin(ctx: AuthCtx, args: Record<string, unknown>): DbResult {
  const restaurantId = String(args.p_restaurant_id ?? "");
  const pin = String(args.p_pin ?? "");
  tenantGuard(ctx, restaurantId);
  const lock = failures.get(restaurantId);
  if (lock && lock.n >= 5 && Date.now() < lock.until) {
    throw new DbFailure("Demasiados intentos. Espera un minuto.", "P0001", 429);
  }
  if (PIN_RE.test(pin)) {
    const rows = db().prepare(
      `SELECT sp.user_id, sp.pin_hash, p.display_name, p.role
         FROM staff_pins sp JOIN profiles p ON p.id = sp.user_id
        WHERE sp.restaurant_id = ?`
    ).all(restaurantId);
    const hit = rows.find((r) => verifyPassword(pin, String(r.pin_hash)));
    if (hit) {
      failures.delete(restaurantId);
      return okResult({ user_id: String(hit.user_id), display_name: hit.display_name ? String(hit.display_name) : null, role: String(hit.role) });
    }
  }
  const cur = failures.get(restaurantId);
  failures.set(restaurantId, { n: (cur && Date.now() < cur.until ? cur.n : 0) + 1, until: Date.now() + 60_000 });
  throw new DbFailure("Código incorrecto", "P0001", 401);
}
