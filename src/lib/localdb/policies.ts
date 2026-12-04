// ============================================================
// Reglas de acceso del modo local — equivalente a las políticas
// RLS de supabase-saas*.sql, con algunos huecos cerrados:
//   • anónimos solo ven órdenes QR de SU restaurante (en Supabase
//     patch2 permitía leer las de todos los restaurantes)
//   • anónimos no reciben settings.manager_pin ni teléfonos/RNC
//   • audit_log es de solo-inserción (no se puede editar/borrar)
//   • nadie (salvo service) puede ascender un perfil a super_admin
// ============================================================

import type { Filter } from "./builder";
import { db, newTableToken, type SqlValue } from "./db";
import { ADMIN_WRITE_TABLES, CATALOG_TABLES, PRIVATE_TABLES, TENANT_TABLES } from "./schema";
import { DbFailure } from "./errors";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type AuthCtx = {
  /** service = cliente admin del servidor (equivale a service_role, sin restricciones) */
  kind: "service" | "anon" | "user";
  user?: { id: string; email: string };
  profile?: { role: string; restaurant_id: string | null; display_name: string | null } | null;
  /** user: restaurant del perfil; anon: cookie tenant_id validada; super_admin: cookie (si hay) */
  tenantId?: string | null;
};

export type ScopeFilter =
  | { col: string; op: "or"; value: (Filter | ScopeFilter)[] }
  | { col: string; op: "insql"; value: { sql: string; params: SqlValue[] } }
  | { col: string; op: "raw"; value: { sql: string; params: SqlValue[] } };

export type Scope = { deny?: string; filters: (Filter | ScopeFilter)[] };

type Op = "select" | "insert" | "update" | "delete";

const DENY = (msg = "new row violates row-level security policy"): Scope => ({ deny: msg, filters: [] });
const ALLOW: Scope = { filters: [] };
const eq = (col: string, value: unknown): Filter => ({ col, op: "eq", value });

function isSuper(ctx: AuthCtx) {
  return ctx.kind === "user" && ctx.profile?.role === "super_admin";
}

export function scopeFor(ctx: AuthCtx, table: string, op: Op): Scope {
  if (PRIVATE_TABLES.has(table)) return DENY(`permission denied for table ${table}`);
  if (ctx.kind === "service" || isSuper(ctx)) return ALLOW;

  const tenant = ctx.tenantId ?? null;
  const role = ctx.profile?.role;

  // ── Tablas globales ────────────────────────────────────────
  if (table === "restaurants") {
    if (op !== "select") return DENY();
    if (ctx.kind === "user" && tenant) {
      return { filters: [{ col: "id", op: "or", value: [eq("id", tenant), eq("status", "active")] }] };
    }
    return { filters: [eq("status", "active")] };
  }

  if (table === "announcements") {
    if (op !== "select") return DENY();
    return {
      filters: [
        eq("active", true),
        { col: "expires_at", op: "raw", value: { sql: `expires_at IS NULL OR expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')`, params: [] } },
      ],
    };
  }

  if (table === "profiles") {
    if (ctx.kind !== "user") return DENY();
    if (op === "select") {
      return {
        filters: [{ col: "id", op: "or", value: [eq("id", ctx.user!.id), ...(tenant ? [eq("restaurant_id", tenant)] : [])] }],
      };
    }
    if (role !== "admin" || !tenant) return DENY();
    return { filters: [eq("restaurant_id", tenant)] };
  }

  if (!TENANT_TABLES.has(table)) return DENY(`permission denied for table ${table}`);

  // ── Tablas por restaurante ─────────────────────────────────
  if (!tenant) return DENY("Sin restaurante activo");

  if (ctx.kind === "anon") {
    if (op === "select") {
      if (CATALOG_TABLES.has(table)) return { filters: [eq("restaurant_id", tenant)] };
      if (table === "orders") return { filters: [eq("restaurant_id", tenant), eq("source", "qr")] };
      if (table === "order_items") {
        return {
          filters: [
            eq("restaurant_id", tenant),
            { col: "order_id", op: "insql", value: { sql: `SELECT id FROM orders WHERE source = 'qr' AND restaurant_id = ?`, params: [tenant] } },
          ],
        };
      }
      return DENY();
    }
    // Los pedidos QR se crean solo por /api/orders/qr, que calcula los precios en el servidor
    return DENY(op === "insert" && (table === "orders" || table === "order_items") ? "Los pedidos del menú se crean por /api/orders/qr" : undefined);
  }

  // Usuario autenticado de un restaurante
  if (op !== "select") {
    if (table === "audit_log" && op !== "insert") return DENY("audit_log es de solo lectura");
    if (table === "day_closures" && op !== "insert") return DENY("Un cierre del día no se puede modificar");
    if (table === "print_jobs") return DENY("La cola de impresión se gestiona por /api/print");
    if (ADMIN_WRITE_TABLES.has(table) && role !== "admin") return DENY("Solo un administrador puede modificar esto");
  }
  return { filters: [eq("restaurant_id", tenant)] };
}

/**
 * Valida/completa los valores que se van a escribir.
 * - Fija restaurant_id al del contexto si no viene (como auto_fill_restaurant_id()).
 * - Rechaza escribir en otro restaurante.
 */
export function checkWrite(ctx: AuthCtx, table: string, op: "insert" | "update", row: Record<string, any>): void {
  const scope = scopeFor(ctx, table, op);
  if (scope.deny) throw new DbFailure(scope.deny, "42501", 403);

  if (TENANT_TABLES.has(table) && op === "insert" && (row.restaurant_id === undefined || row.restaurant_id === null)) {
    if (ctx.tenantId) row.restaurant_id = ctx.tenantId;
    else if (table !== "audit_log") {
      throw new DbFailure(`Cannot insert into ${table} without restaurant_id (no tenant context)`, "P0001");
    }
  }

  // El PIN del gerente solo se cambia por RPC (set_manager_pin), cifrado
  if (table === "settings") delete row.manager_pin;
  // Cada mesa nueva nace con su código de QR
  if (table === "floor_tables" && op === "insert" && !row.qr_token) row.qr_token = newTableToken();

  if (ctx.kind === "service" || isSuper(ctx)) return;

  if ("restaurant_id" in row && row.restaurant_id !== undefined && row.restaurant_id !== ctx.tenantId) {
    throw new DbFailure("new row violates row-level security policy (restaurant_id)", "42501", 403);
  }
  if (table === "profiles" && row.role === "super_admin") {
    throw new DbFailure("No se puede asignar el rol super_admin", "42501", 403);
  }
  if (ctx.kind === "anon") {
    if (table === "orders") {
      if (row.source !== "qr") throw new DbFailure("Las órdenes públicas deben ser source='qr'", "42501", 403);
      // Un cliente anónimo no puede auto-asignarse estados avanzados ni NCF
      row.status = "pending";
      for (const k of ["ncf", "ncf_type", "ncf_issued_at", "shift_id", "refunded_amount", "refunded_at", "discount_amount", "discount_percent"]) delete row[k];
    }
    if (table === "order_items") {
      // Solo se pueden añadir líneas a una orden QR reciente y pendiente de este restaurante
      const ok = db()
        .prepare(
          `SELECT 1 AS ok FROM orders WHERE id = ? AND restaurant_id = ? AND source = 'qr' AND status = 'pending'
             AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 minutes')`
        )
        .get(String(row.order_id ?? ""), ctx.tenantId ?? "");
      if (!ok) throw new DbFailure("La orden no admite más productos", "42501", 403);
    }
  }
}

/** Oculta columnas sensibles según quién lee. */
export function redact(ctx: AuthCtx, table: string, row: Record<string, any>): Record<string, any> {
  if (table === "settings" && "manager_pin" in row) {
    const rest = { ...row };
    delete rest.manager_pin;
    row = rest;
  }
  if (ctx.kind === "service" || isSuper(ctx)) return row;
  if (table === "restaurants") {
    const rest = { ...row };
    delete rest.internal_notes;
    return rest;
  }
  if (ctx.kind === "anon") {
    if (table === "settings") {
      const rest = { ...row };
      delete rest.manager_pin;
      return rest;
    }
    if (table === "orders") {
      return { ...row, customer_phone: null, customer_rnc: null, customer_id: null };
    }
  }
  return row;
}
