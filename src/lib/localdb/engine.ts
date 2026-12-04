// ============================================================
// Motor de consultas SQLite (solo servidor).
//
// Ejecuta un QuerySpec (ver builder.ts) aplicando:
//   • validación de tabla/columnas contra el esquema real (no hay
//     SQL concatenado con datos del cliente: todo va parametrizado)
//   • reglas de acceso por tenant equivalentes a las políticas RLS
//     de los supabase-*.sql (ver policies.ts)
//   • relaciones embebidas estilo PostgREST: "*, order_items(*)",
//     "ingredient:ingredients(name, unit)", anidadas
//   • triggers de Postgres que no se pueden expresar en SQLite
//     (auditoría, restaurant_id automático, order_number)
//   • eventos realtime para las suscripciones SSE
// ============================================================

import { randomUUID } from "node:crypto";
import { db, tableMeta, tx, nowIso, type SqlValue, type TableMeta } from "./db";
import { AUDITED, TENANT_TABLES } from "./schema";
import { okResult, errResult, type DbResult, type QuerySpec, type Filter } from "./builder";
import { scopeFor, checkWrite, redact, type AuthCtx, type ScopeFilter } from "./policies";
import { emitChange } from "./events";
import { DbFailure } from "./errors";
import { managerPinStatus, setManagerPin, setStaffPin, staffPinStatus, verifyManagerPin, verifyStaffPin } from "./staff-pins";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

export { DbFailure };

// ── Utilidades de identificadores y valores ───────────────────
const q = (id: string) => `"${id.replace(/"/g, '""')}"`;

function requireTable(table: string): TableMeta {
  const m = tableMeta(table);
  if (!m) throw new DbFailure(`relation "public.${table}" does not exist`, "42P01", 404);
  return m;
}

function requireColumn(meta: TableMeta, col: string): void {
  if (!meta.columns.has(col)) {
    throw new DbFailure(`Could not find the '${col}' column of '${meta.name}'`, "PGRST204", 400);
  }
}

const ISO_WITH_TZ = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

function normalizeScalar(v: unknown): SqlValue {
  if (v === undefined || v === null) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "string" && ISO_WITH_TZ.test(v)) {
    const d = new Date(v);
    return isNaN(d.getTime()) ? v : d.toISOString();
  }
  if (typeof v === "number" || typeof v === "string" || typeof v === "bigint") return v;
  return JSON.stringify(v);
}

function encode(meta: TableMeta, col: string, v: unknown): SqlValue {
  const t = meta.columns.get(col)?.type ?? "";
  if (v === undefined || v === null) return null;
  if (t === "JSON" || t === "JSONARRAY") return JSON.stringify(v);
  if (t === "BOOLEAN") return v ? 1 : 0;
  if ((t === "REAL" || t === "INTEGER") && typeof v === "string" && v.trim() !== "" && !isNaN(Number(v))) {
    return Number(v);
  }
  return normalizeScalar(v);
}

function decodeRow(meta: TableMeta, raw: Record<string, SqlValue>): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === "__rowid") continue;
    const t = meta.columns.get(k)?.type ?? "";
    if (v === null) out[k] = null;
    else if (t === "BOOLEAN") out[k] = v === 1 || v === "1" || v === "true";
    else if ((t === "JSON" || t === "JSONARRAY") && typeof v === "string") {
      try { out[k] = JSON.parse(v); } catch { out[k] = v; }
    } else if (typeof v === "bigint") out[k] = Number(v);
    else out[k] = v;
  }
  return out;
}

// ── WHERE ─────────────────────────────────────────────────────
type AnyFilter = Filter | ScopeFilter;

function buildWhere(meta: TableMeta, filters: AnyFilter[], params: SqlValue[]): string {
  const parts: string[] = [];
  for (const f of filters) parts.push(filterSql(meta, f, params));
  return parts.length ? parts.join(" AND ") : "1=1";
}

function filterSql(meta: TableMeta, f: AnyFilter, params: SqlValue[]): string {
  if (f.op === "or") {
    const subs = (f.value as AnyFilter[]).map((s) => filterSql(meta, s, params));
    return `(${subs.join(" OR ")})`;
  }
  if (f.op === "insql") {
    requireColumn(meta, f.col);
    const v = f.value as { sql: string; params: SqlValue[] };
    params.push(...v.params);
    return `${q(f.col)} IN (${v.sql})`;
  }
  if (f.op === "raw") {
    const v = f.value as { sql: string; params: SqlValue[] };
    params.push(...v.params);
    return `(${v.sql})`;
  }
  if (f.col.includes(".")) {
    throw new DbFailure(`Filtro sobre relación embebida no soportado en modo local: ${f.col}`, "LOCAL_UNSUPPORTED");
  }
  requireColumn(meta, f.col);
  const c = q(f.col);
  const val = f.value;
  switch (f.op) {
    case "eq":
      if (val === null) return `${c} IS NULL`;
      params.push(normalizeScalar(val));
      return `${c} = ?`;
    case "neq":
      if (val === null) return `${c} IS NOT NULL`;
      params.push(normalizeScalar(val));
      return `(${c} IS NULL OR ${c} <> ?)`;
    case "gt": case "gte": case "lt": case "lte": {
      const op = { gt: ">", gte: ">=", lt: "<", lte: "<=" }[f.op];
      params.push(normalizeScalar(val));
      return `${c} ${op} ?`;
    }
    case "in": {
      const arr = Array.isArray(val) ? val : [];
      if (arr.length === 0) return "0=1";
      params.push(...arr.map(normalizeScalar));
      return `${c} IN (${arr.map(() => "?").join(",")})`;
    }
    case "is":
      if (val === null) return `${c} IS NULL`;
      params.push(val ? 1 : 0);
      return `${c} = ?`;
    case "like":
    case "ilike":
      params.push(String(val));
      return `${c} LIKE ?`;
    default:
      throw new DbFailure(`Operador no soportado: ${String((f as Filter).op)}`, "LOCAL_UNSUPPORTED");
  }
}

/** Evalúa filtros de política sobre una fila ya leída (para realtime). */
export function rowMatches(table: string, row: Row, filters: AnyFilter[]): boolean {
  if (filters.length === 0) return true;
  const meta = requireTable(table);
  const params: SqlValue[] = [];
  const cols = [...meta.columns.keys()];
  const where = buildWhere(meta, filters, params);
  // Evaluamos con una subconsulta VALUES para reutilizar exactamente la misma lógica SQL.
  const values = cols.map((c) => encode(meta, c, row[c]));
  const sql = `SELECT 1 AS ok FROM (SELECT ${cols.map((c) => `? AS ${q(c)}`).join(", ")}) WHERE ${where}`;
  return !!db().prepare(sql).get(...values, ...params);
}

// ── Parser de select estilo PostgREST ─────────────────────────
type SelNode =
  | { kind: "star" }
  | { kind: "col"; name: string; alias: string }
  | { kind: "embed"; alias: string; table: string; hint?: string; children: SelNode[] };

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

export function parseSelect(s: string | undefined): SelNode[] {
  const src = (s ?? "*").replace(/\s+/g, " ").trim() || "*";
  return splitTop(src).map((part): SelNode => {
    if (part === "*") return { kind: "star" };
    const paren = part.indexOf("(");
    if (paren > 0 && part.endsWith(")")) {
      const head = part.slice(0, paren).trim();
      const inner = part.slice(paren + 1, -1);
      let alias: string, rest: string;
      if (head.includes(":")) [alias, rest] = head.split(":").map((x) => x.trim());
      else { alias = ""; rest = head; }
      const [table, hint] = rest.split("!").map((x) => x.trim());
      return { kind: "embed", alias: alias || table, table, hint, children: parseSelect(inner) };
    }
    const clean = part.split("::")[0].trim();
    if (clean.includes(":")) {
      const [alias, name] = clean.split(":").map((x) => x.trim());
      return { kind: "col", name, alias };
    }
    return { kind: "col", name: clean, alias: clean };
  });
}

// ── Lectura ───────────────────────────────────────────────────
function readRows(ctx: AuthCtx, table: string, userFilters: Filter[], spec?: Partial<QuerySpec>): { rows: Row[]; count: number | null } {
  const meta = requireTable(table);
  const scope = scopeFor(ctx, table, "select");
  if (scope.deny) return { rows: [], count: 0 }; // RLS: sin acceso = 0 filas, no error
  const params: SqlValue[] = [];
  const where = buildWhere(meta, [...userFilters, ...scope.filters], params);

  let count: number | null = null;
  if (spec?.count === "exact") {
    const r = db().prepare(`SELECT COUNT(*) AS n FROM ${q(table)} WHERE ${where}`).get(...params);
    count = Number(r?.n ?? 0);
    if (spec.head) return { rows: [], count };
  }

  let sql = `SELECT * FROM ${q(table)} WHERE ${where}`;
  if (spec?.order?.length) {
    const parts = spec.order.map((o) => {
      requireColumn(meta, o.col);
      // Postgres: ASC → nulls al final, DESC → nulls primero (salvo que se indique)
      const nullsFirst = o.nullsFirst ?? !o.ascending;
      return `(${q(o.col)} IS NULL) ${nullsFirst ? "DESC" : "ASC"}, ${q(o.col)} ${o.ascending ? "ASC" : "DESC"}`;
    });
    sql += ` ORDER BY ${parts.join(", ")}`;
  }
  if (spec?.limit !== undefined || spec?.offset !== undefined) {
    sql += ` LIMIT ? OFFSET ?`;
    params.push(spec?.limit ?? -1, spec?.offset ?? 0);
  }
  const rows = db().prepare(sql).all(...params).map((r) => redact(ctx, table, decodeRow(meta, r)));
  return { rows, count };
}

function resolveRelation(parent: string, target: string, hint?: string) {
  const pm = requireTable(parent);
  const tm = requireTable(target);
  const m2o = pm.fks.filter((f) => f.table === target && (!hint || f.from === hint));
  if (m2o.length) return { type: "m2o" as const, localCol: m2o[0].from, remoteCol: m2o[0].to };
  const o2m = tm.fks.filter((f) => f.table === parent && (!hint || f.from === hint));
  if (o2m.length) return { type: "o2m" as const, localCol: o2m[0].to, remoteCol: o2m[0].from };
  throw new DbFailure(
    `Could not find a relationship between '${parent}' and '${target}' in the schema cache`,
    "PGRST200"
  );
}

function shape(ctx: AuthCtx, table: string, rows: Row[], nodes: SelNode[]): Row[] {
  if (rows.length === 0) return rows;
  const meta = requireTable(table);
  const embeds = nodes.filter((n): n is Extract<SelNode, { kind: "embed" }> => n.kind === "embed");
  const embedded = new Map<string, Map<unknown, Row[]>>();
  const relInfo = new Map<string, ReturnType<typeof resolveRelation>>();

  for (const e of embeds) {
    const rel = resolveRelation(table, e.table, e.hint);
    relInfo.set(e.alias, rel);
    const keys = [...new Set(rows.map((r) => r[rel.localCol]).filter((v) => v !== null && v !== undefined))];
    const grouped = new Map<unknown, Row[]>();
    if (keys.length) {
      const { rows: childRows } = readRows(ctx, e.table, [{ col: rel.remoteCol, op: "in", value: keys }]);
      const shapedChildren = shape(ctx, e.table, childRows, e.children);
      // shape() proyecta columnas; necesitamos la clave remota aunque no se haya pedido
      childRows.forEach((raw, i) => {
        const k = raw[rel.remoteCol];
        if (!grouped.has(k)) grouped.set(k, []);
        grouped.get(k)!.push(shapedChildren[i]);
      });
    }
    embedded.set(e.alias, grouped);
  }

  const hasStar = nodes.some((n) => n.kind === "star");
  return rows.map((r) => {
    const out: Row = {};
    if (hasStar) Object.assign(out, r);
    for (const n of nodes) {
      if (n.kind === "col") {
        if (!meta.columns.has(n.name)) {
          throw new DbFailure(`column ${table}.${n.name} does not exist`, "42703");
        }
        out[n.alias] = r[n.name] ?? null;
      } else if (n.kind === "embed") {
        const rel = relInfo.get(n.alias)!;
        const list = embedded.get(n.alias)!.get(r[rel.localCol]) ?? [];
        out[n.alias] = rel.type === "m2o" ? list[0] ?? null : list;
      }
    }
    return out;
  });
}

// ── Escritura ─────────────────────────────────────────────────
function prepareInsertRow(ctx: AuthCtx, meta: TableMeta, input: Row): Row {
  const row: Row = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined) continue;
    requireColumn(meta, k);
    row[k] = v;
  }
  checkWrite(ctx, meta.name, "insert", row); // puede fijar restaurant_id o lanzar
  const idCol = meta.columns.get("id");
  if (idCol && idCol.type === "TEXT" && (row.id === undefined || row.id === null)) row.id = randomUUID();
  if (meta.name === "orders" && (row.order_number === undefined || row.order_number === null)) {
    const r = db()
      .prepare(`SELECT COALESCE(MAX(order_number), 0) + 1 AS n FROM orders WHERE restaurant_id = ?`)
      .get(row.restaurant_id ?? null);
    row.order_number = Number(r?.n ?? 1);
  }
  return row;
}

function insertOne(meta: TableMeta, row: Row): Row {
  const cols = Object.keys(row);
  const sql = cols.length
    ? `INSERT INTO ${q(meta.name)} (${cols.map(q).join(", ")}) VALUES (${cols.map(() => "?").join(", ")}) RETURNING *`
    : `INSERT INTO ${q(meta.name)} DEFAULT VALUES RETURNING *`;
  const raw = db().prepare(sql).get(...cols.map((c) => encode(meta, c, row[c])));
  return decodeRow(meta, raw!);
}

function updateRows(ctx: AuthCtx, meta: TableMeta, oldRaw: Record<string, SqlValue>[], values: Row): { old: Row; new: Row }[] {
  if (oldRaw.length === 0) return [];
  const set: Row = {};
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) continue;
    requireColumn(meta, k);
    set[k] = v;
  }
  if (meta.columns.has("updated_at") && set.updated_at === undefined) set.updated_at = nowIso();
  checkWrite(ctx, meta.name, "update", set);
  const cols = Object.keys(set);
  if (cols.length === 0) return oldRaw.map((r) => ({ old: decodeRow(meta, r), new: decodeRow(meta, r) }));
  const stmt = db().prepare(
    `UPDATE ${q(meta.name)} SET ${cols.map((c) => `${q(c)} = ?`).join(", ")} WHERE rowid = ? RETURNING *`
  );
  const enc = cols.map((c) => encode(meta, c, set[c]));
  return oldRaw.map((r) => {
    const updated = stmt.get(...enc, r.__rowid as number);
    return { old: decodeRow(meta, r), new: decodeRow(meta, updated!) };
  });
}

function selectForWrite(ctx: AuthCtx, meta: TableMeta, op: "update" | "delete", filters: AnyFilter[]) {
  const scope = scopeFor(ctx, meta.name, op);
  if (scope.deny) throw new DbFailure(scope.deny, "42501", 403);
  const params: SqlValue[] = [];
  const where = buildWhere(meta, [...filters, ...scope.filters], params);
  return db().prepare(`SELECT rowid AS __rowid, * FROM ${q(meta.name)} WHERE ${where}`).all(...params);
}

// ── Auditoría (equivale a audit_trigger() de supabase-ops.sql) ─
function audit(ctx: AuthCtx, table: string, action: "insert" | "update" | "delete", oldRow: Row | null, newRow: Row | null) {
  if (!AUDITED[table]?.includes(action)) return;
  let changes: Row | null;
  if (action === "update") {
    const diff: Row = {};
    for (const k of Object.keys(newRow ?? {})) {
      if (k === "updated_at") continue;
      if (JSON.stringify(oldRow?.[k]) !== JSON.stringify(newRow?.[k])) diff[k] = { from: oldRow?.[k] ?? null, to: newRow?.[k] ?? null };
    }
    if (Object.keys(diff).length === 0) return;
    changes = diff;
  } else {
    changes = action === "insert" ? newRow : oldRow;
  }
  const row = newRow ?? oldRow ?? {};
  const meta = requireTable("audit_log");
  insertOne(meta, {
    id: randomUUID(),
    restaurant_id: row.restaurant_id ?? ctx.tenantId ?? null,
    user_id: ctx.user?.id ?? null,
    user_name: ctx.profile?.display_name ?? ctx.user?.email ?? null,
    action: action === "insert" ? "create" : action,
    entity: table,
    entity_id: row.id != null ? String(row.id) : null,
    changes,
  });
}

// ── Punto de entrada ──────────────────────────────────────────
function finish(spec: QuerySpec, rows: Row[], count: number | null, status = 200): DbResult {
  if (spec.head) return okResult(null, count, status);
  if (spec.single) {
    if (rows.length === 1) return okResult(rows[0], count, status);
    if (rows.length === 0 && spec.single === "maybe") return okResult(null, count, status);
    return {
      data: null,
      error: {
        message: "JSON object requested, multiple (or no) rows returned",
        code: "PGRST116",
        details: `The result contains ${rows.length} rows`,
        hint: null,
      },
      count,
      status: 406,
      statusText: "Not Acceptable",
    };
  }
  return okResult(rows, count, status);
}

function sqliteErrorCode(msg: string): string {
  if (/UNIQUE constraint/i.test(msg)) return "23505";
  if (/FOREIGN KEY constraint/i.test(msg)) return "23503";
  if (/NOT NULL constraint/i.test(msg)) return "23502";
  if (/CHECK constraint/i.test(msg)) return "23514";
  return "LOCAL";
}

export function execute(ctx: AuthCtx, spec: QuerySpec): DbResult {
  try {
    return run(ctx, spec);
  } catch (e) {
    if (e instanceof DbFailure) return { ...errResult(e.message, e.code, e.status) };
    const msg = e instanceof Error ? e.message : String(e);
    return errResult(msg, sqliteErrorCode(msg), 400);
  }
}

function run(ctx: AuthCtx, spec: QuerySpec): DbResult {
  const meta = requireTable(spec.table);
  const nodes = parseSelect(spec.columns);
  const events: Parameters<typeof emitChange>[0][] = [];

  if (spec.action === "select") {
    const { rows, count } = readRows(ctx, spec.table, spec.filters, spec);
    return finish(spec, shape(ctx, spec.table, rows, nodes), count);
  }

  if ((spec.action === "update" || spec.action === "delete") && spec.filters.length === 0) {
    throw new DbFailure(`${spec.action.toUpperCase()} requires a WHERE clause`, "21000");
  }

  const written: Row[] = tx(() => {
    const out: Row[] = [];
    if (spec.action === "insert" || spec.action === "upsert") {
      const list = (Array.isArray(spec.values) ? spec.values : [spec.values ?? {}]) as Row[];
      for (const input of list) {
        if (spec.action === "upsert") {
          const conflict = (spec.onConflict ?? meta.pk.join(",")).split(",").map((s) => s.trim()).filter(Boolean);
          if (!conflict.length) throw new DbFailure(`upsert sin clave de conflicto en ${meta.name}`);
          // En tablas multi-tenant la clave natural siempre incluye restaurant_id
          const prepared = prepareInsertRow(ctx, meta, input);
          const keyCols = TENANT_TABLES.has(meta.name) && !conflict.includes("restaurant_id") && meta.name !== "settings"
            ? [...conflict, "restaurant_id"] : conflict;
          const keyFilters: Filter[] = keyCols.map((c) => ({ col: c, op: "eq", value: prepared[c] ?? null }));
          const existing = selectForWrite(ctx, meta, "update", keyFilters);
          if (existing.length) {
            if (spec.ignoreDuplicates) continue;
            const updateVals: Row = { ...input };
            for (const c of keyCols) delete updateVals[c];
            delete updateVals.id;
            for (const ch of updateRows(ctx, meta, existing, updateVals)) {
              audit(ctx, meta.name, "update", ch.old, ch.new);
              events.push({ table: meta.name, type: "UPDATE", old: ch.old, new: ch.new });
              out.push(ch.new);
            }
            continue;
          }
          const created = insertOne(meta, prepared);
          audit(ctx, meta.name, "insert", null, created);
          events.push({ table: meta.name, type: "INSERT", old: null, new: created });
          out.push(created);
        } else {
          const created = insertOne(meta, prepareInsertRow(ctx, meta, input));
          audit(ctx, meta.name, "insert", null, created);
          events.push({ table: meta.name, type: "INSERT", old: null, new: created });
          out.push(created);
        }
      }
    } else if (spec.action === "update") {
      const old = selectForWrite(ctx, meta, "update", spec.filters);
      for (const ch of updateRows(ctx, meta, old, (spec.values ?? {}) as Row)) {
        audit(ctx, meta.name, "update", ch.old, ch.new);
        events.push({ table: meta.name, type: "UPDATE", old: ch.old, new: ch.new });
        out.push(ch.new);
      }
    } else if (spec.action === "delete") {
      const old = selectForWrite(ctx, meta, "delete", spec.filters);
      const del = db().prepare(`DELETE FROM ${q(meta.name)} WHERE rowid = ?`);
      for (const r of old) {
        del.run(r.__rowid as number);
        const oldRow = decodeRow(meta, r);
        audit(ctx, meta.name, "delete", oldRow, null);
        events.push({ table: meta.name, type: "DELETE", old: oldRow, new: null });
        out.push(oldRow);
      }
    }
    return out;
  });

  // Los triggers SQL (reembolsos, CRM) pueden haber cambiado órdenes: avisamos.
  for (const ev of events) emitChange(ev);
  if (spec.table === "refunds") {
    for (const r of written) {
      const o = db().prepare(`SELECT * FROM orders WHERE id = ?`).get(r.order_id);
      if (o) emitChange({ table: "orders", type: "UPDATE", old: null, new: decodeRow(requireTable("orders"), o) });
    }
  }

  const status = spec.action === "insert" ? 201 : 200;
  if (!spec.returning) return { data: null, error: null, count: spec.count ? written.length : null, status, statusText: "OK" };
  const visible = written.map((r) => redact(ctx, meta.name, r));
  return finish(spec, shape(ctx, spec.table, visible, nodes), spec.count ? written.length : null, status);
}

// ── RPC ───────────────────────────────────────────────────────
export function rpc(ctx: AuthCtx, fn: string, args: Record<string, unknown>): DbResult {
  try {
    if (fn === "assign_ncf") return assignNcf(ctx, args);
    if (fn === "top_selling_products") return topSellingProducts(ctx, args);
    if (fn === "set_staff_pin") return setStaffPin(ctx, args);
    if (fn === "verify_staff_pin") return verifyStaffPin(ctx, args);
    if (fn === "staff_pin_status") return staffPinStatus(ctx, args);
    if (fn === "set_manager_pin") return setManagerPin(ctx, args);
    if (fn === "verify_manager_pin") return verifyManagerPin(ctx, args);
    if (fn === "manager_pin_status") return managerPinStatus(ctx, args);
    throw new DbFailure(`Could not find the function public.${fn}`, "PGRST202", 404);
  } catch (e) {
    if (e instanceof DbFailure) return errResult(e.message, e.code, e.status);
    return errResult(e instanceof Error ? e.message : String(e));
  }
}

/** Ranking agregado equivalente a la función SQL de Supabase para el POS. */
function topSellingProducts(ctx: AuthCtx, args: Record<string, unknown>): DbResult {
  const restaurantId = String(args.p_restaurant_id ?? "");
  const since = String(args.p_since ?? "");
  const scope = scopeFor(ctx, "order_items", "select");
  if (scope.deny || ctx.kind === "anon") {
    throw new DbFailure("Sin permiso para consultar ventas", "42501", 403);
  }
  if (ctx.kind === "user" && ctx.profile?.role !== "super_admin" && ctx.tenantId !== restaurantId) {
    throw new DbFailure("Sin permiso para consultar otro restaurante", "42501", 403);
  }
  if (!restaurantId || Number.isNaN(Date.parse(since))) {
    throw new DbFailure("Parámetros inválidos para top_selling_products", "22023", 400);
  }
  const rows = db().prepare(
    `SELECT oi.product_id AS product_id, SUM(oi.quantity) AS quantity_sold
       FROM order_items oi
       INNER JOIN orders o ON o.id = oi.order_id AND o.restaurant_id = oi.restaurant_id
      WHERE oi.restaurant_id = ? AND oi.created_at >= ? AND o.status = 'delivered'
      GROUP BY oi.product_id
      ORDER BY quantity_sold DESC, oi.product_id ASC
      LIMIT 12`
  ).all(restaurantId, since);
  return okResult(rows);
}

/** Asigna el siguiente NCF de forma atómica (equivale a la función SQL assign_ncf). */
function assignNcf(ctx: AuthCtx, args: Record<string, unknown>): DbResult {
  const restaurantId = String(args.p_restaurant_id ?? "");
  const tipo = String(args.p_tipo ?? "");
  // Cualquier usuario del restaurante (caja incluida) puede tomar el siguiente
  // NCF al cobrar; editar las secuencias sigue siendo solo de administradores.
  // Equivale a la función SECURITY DEFINER assign_ncf de Postgres.
  const scope = scopeFor(ctx, "ncf_sequences", "select");
  if (scope.deny || ctx.kind === "anon") throw new DbFailure("Sin permiso para asignar NCF", "42501", 403);
  if (ctx.kind === "user" && ctx.profile?.role !== "super_admin" && ctx.tenantId !== restaurantId) {
    throw new DbFailure("Sin permiso para asignar NCF en otro restaurante", "42501", 403);
  }
  const meta = requireTable("ncf_sequences");
  return tx(() => {
    const seq = db().prepare(
      `SELECT rowid AS __rowid, * FROM ncf_sequences
        WHERE restaurant_id = ? AND tipo = ? AND active = 1
          AND current < range_end
          AND (expires_at IS NULL OR substr(expires_at, 1, 10) >= date('now'))
        ORDER BY created_at ASC LIMIT 1`
    ).get(restaurantId, tipo);
    if (!seq) throw new DbFailure(`No hay secuencia NCF ${tipo} disponible`, "P0001");
    const next = Math.max(Number(seq.current), Number(seq.range_start) - 1) + 1;
    const updated = db().prepare(`UPDATE ncf_sequences SET current = ? WHERE rowid = ? RETURNING *`).get(next, seq.__rowid as number);
    emitChange({ table: "ncf_sequences", type: "UPDATE", old: decodeRow(meta, seq), new: decodeRow(meta, updated!) });
    return okResult(`${seq.prefix}${String(next).padStart(8, "0")}`);
  });
}
