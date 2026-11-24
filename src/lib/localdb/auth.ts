// ============================================================
// Autenticación local (solo servidor): usuarios con contraseña
// scrypt + sesiones opacas en cookie httpOnly.
// Imita la forma de los objetos de Supabase Auth para que el
// código existente (user.id, user.email, ...) siga funcionando.
// ============================================================

import { randomBytes, randomUUID, createHash } from "node:crypto";
import { db, nowIso, type SqlValue } from "./db";
import { hashPassword, verifyPassword } from "./password";
import type { AuthCtx } from "./policies";

export const SESSION_COOKIE = "aurafood_session";
export const SESSION_DAYS = 30;

/* eslint-disable @typescript-eslint/no-explicit-any */
export type LocalUser = {
  id: string;
  email: string;
  aud: "authenticated";
  role: "authenticated";
  app_metadata: Record<string, unknown>;
  user_metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  last_sign_in_at: string | null;
  email_confirmed_at: string;
};

function toUser(r: Record<string, SqlValue> | undefined): LocalUser | null {
  if (!r) return null;
  let meta: Record<string, unknown> = {};
  try { meta = JSON.parse(String(r.user_metadata ?? "{}")); } catch { /* vacío */ }
  return {
    id: String(r.id),
    email: String(r.email),
    aud: "authenticated",
    role: "authenticated",
    app_metadata: { provider: "email" },
    user_metadata: meta,
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
    last_sign_in_at: r.last_sign_in_at ? String(r.last_sign_in_at) : null,
    email_confirmed_at: String(r.created_at),
  };
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

// ── Usuarios ──────────────────────────────────────────────────
export function createUser(input: { email: string; password: string; user_metadata?: Record<string, unknown> }): LocalUser {
  const email = input.email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Email inválido");
  if (!input.password || input.password.length < 6) throw new Error("Password should be at least 6 characters");
  if (db().prepare(`SELECT 1 AS x FROM users WHERE email = ?`).get(email)) {
    throw new Error("A user with this email address has already been registered");
  }
  const id = randomUUID();
  db().prepare(`INSERT INTO users (id, email, password_hash, user_metadata) VALUES (?, ?, ?, ?)`)
    .run(id, email, hashPassword(input.password), JSON.stringify(input.user_metadata ?? {}));
  // Igual que handle_new_user(): todo usuario nuevo tiene perfil (cajero sin restaurante)
  db().prepare(`INSERT OR IGNORE INTO profiles (id, role, display_name) VALUES (?, 'cashier', ?)`)
    .run(id, String(input.user_metadata?.display_name ?? email.split("@")[0]));
  return getUserById(id)!;
}

export function getUserById(id: string): LocalUser | null {
  return toUser(db().prepare(`SELECT * FROM users WHERE id = ?`).get(id));
}

export function listUsers(page = 1, perPage = 50): LocalUser[] {
  const rows = db().prepare(`SELECT * FROM users ORDER BY created_at ASC LIMIT ? OFFSET ?`)
    .all(perPage, Math.max(0, page - 1) * perPage);
  return rows.map((r) => toUser(r)!);
}

export function updateUser(id: string, attrs: { password?: string; email?: string; user_metadata?: Record<string, unknown> }): LocalUser {
  const u = getUserById(id);
  if (!u) throw new Error("User not found");
  if (attrs.password !== undefined) {
    if (attrs.password.length < 6) throw new Error("Password should be at least 6 characters");
    db().prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(hashPassword(attrs.password), nowIso(), id);
    db().prepare(`DELETE FROM sessions WHERE user_id = ?`).run(id); // cerrar sesiones abiertas
  }
  if (attrs.email !== undefined) {
    db().prepare(`UPDATE users SET email = ?, updated_at = ? WHERE id = ?`).run(attrs.email.trim().toLowerCase(), nowIso(), id);
  }
  if (attrs.user_metadata !== undefined) {
    db().prepare(`UPDATE users SET user_metadata = ?, updated_at = ? WHERE id = ?`)
      .run(JSON.stringify({ ...u.user_metadata, ...attrs.user_metadata }), nowIso(), id);
  }
  return getUserById(id)!;
}

export function deleteUser(id: string): void {
  db().prepare(`DELETE FROM users WHERE id = ?`).run(id);
}

// ── Sesiones ──────────────────────────────────────────────────
const failed = new Map<string, { n: number; until: number }>();

export function signIn(emailRaw: string, password: string): { token: string; user: LocalUser; expiresAt: string } {
  const email = (emailRaw ?? "").trim().toLowerCase();
  const lock = failed.get(email);
  if (lock && lock.n >= 5 && Date.now() < lock.until) {
    throw new Error("Demasiados intentos. Espera un minuto e inténtalo de nuevo.");
  }
  const row = db().prepare(`SELECT * FROM users WHERE email = ?`).get(email);
  if (!row || !verifyPassword(password ?? "", String(row.password_hash))) {
    const cur = failed.get(email);
    failed.set(email, { n: (cur && Date.now() < cur.until ? cur.n : 0) + 1, until: Date.now() + 60_000 });
    throw new Error("Invalid login credentials");
  }
  failed.delete(email);
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString();
  db().prepare(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)`).run(sha256(token), String(row.id), expiresAt);
  db().prepare(`UPDATE users SET last_sign_in_at = ? WHERE id = ?`).run(nowIso(), String(row.id));
  db().prepare(`DELETE FROM sessions WHERE expires_at < ?`).run(nowIso());
  return { token, user: getUserById(String(row.id))!, expiresAt };
}

export function userFromToken(token: string | undefined | null): LocalUser | null {
  if (!token) return null;
  const s = db().prepare(`SELECT user_id, expires_at FROM sessions WHERE token_hash = ?`).get(sha256(token));
  if (!s || String(s.expires_at) < nowIso()) return null;
  return getUserById(String(s.user_id));
}

export function signOut(token: string | undefined | null): void {
  if (token) db().prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(sha256(token));
}

// ── Contexto de acceso ────────────────────────────────────────
function activeTenant(id: string | undefined | null): string | null {
  if (!id) return null;
  const r = db().prepare(`SELECT id FROM restaurants WHERE id = ? AND status = 'active'`).get(id);
  return r ? String(r.id) : null;
}

export function buildCtx(token: string | undefined | null, tenantCookie: string | undefined | null): AuthCtx {
  const user = userFromToken(token);
  if (!user) return { kind: "anon", tenantId: activeTenant(tenantCookie) };
  const p = db().prepare(`SELECT role, restaurant_id, display_name FROM profiles WHERE id = ?`).get(user.id) as any;
  const profile = p ? { role: String(p.role), restaurant_id: p.restaurant_id ?? null, display_name: p.display_name ?? null } : null;
  const tenantId = profile?.role === "super_admin"
    ? (tenantCookie ? String(tenantCookie) : profile.restaurant_id)
    : profile?.restaurant_id ?? null;
  return { kind: "user", user: { id: user.id, email: user.email }, profile, tenantId };
}

export const SERVICE_CTX: AuthCtx = { kind: "service", tenantId: null };
