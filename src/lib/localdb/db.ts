// ============================================================
// Conexión SQLite (solo servidor). Usa el módulo nativo de Node
// `node:sqlite` (Node >= 22.13), sin dependencias nativas que
// compilar en Windows.
// ============================================================

import path from "node:path";
import fs from "node:fs";
import { COLUMN_MIGRATIONS, SCHEMA_SQL, SCHEMA_VERSION } from "./schema";
import { seedIfEmpty } from "./seed";
import { hashPassword } from "./password";
import { randomBytes } from "node:crypto";

/** Código del QR de una mesa: 12 caracteres hex, imposible de adivinar a mano. */
export function newTableToken(): string {
  return randomBytes(6).toString("hex");
}

// Tipos mínimos de node:sqlite (@types/node 20 aún no los trae).
export type SqlValue = string | number | bigint | null | Uint8Array;
export interface StatementSync {
  all(...params: SqlValue[]): Record<string, SqlValue>[];
  get(...params: SqlValue[]): Record<string, SqlValue> | undefined;
  run(...params: SqlValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
}
export interface DatabaseSync {
  exec(sql: string): void;
  prepare(sql: string): StatementSync;
  close(): void;
}

export type ColumnInfo = { name: string; type: string; notnull: boolean; pk: boolean; hasDefault: boolean };
export type ForeignKey = { from: string; table: string; to: string };
export type TableMeta = { name: string; columns: Map<string, ColumnInfo>; fks: ForeignKey[]; pk: string[] };

type Store = { db: DatabaseSync; meta: Map<string, TableMeta>; file: string };
const g = globalThis as unknown as { __aurafoodDb?: Store };

export function dataDir(): string {
  return path.resolve(process.env.LOCAL_DATA_DIR || path.join(process.cwd(), "data"));
}

export function dbFile(): string {
  return path.resolve(process.env.LOCAL_DB_PATH || path.join(dataDir(), "aurafood.db"));
}

function loadMeta(db: DatabaseSync): Map<string, TableMeta> {
  const meta = new Map<string, TableMeta>();
  const tables = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)
    .all() as { name: string }[];
  for (const { name } of tables) {
    const cols = db.prepare(`PRAGMA table_info("${name}")`).all() as {
      name: string; type: string; notnull: number; pk: number; dflt_value: unknown;
    }[];
    const fks = db.prepare(`PRAGMA foreign_key_list("${name}")`).all() as {
      from: string; table: string; to: string | null;
    }[];
    const columns = new Map<string, ColumnInfo>();
    for (const c of cols) {
      columns.set(c.name, {
        name: c.name,
        type: (c.type || "").toUpperCase(),
        notnull: !!c.notnull,
        pk: c.pk > 0,
        hasDefault: c.dflt_value !== null,
      });
    }
    meta.set(name, {
      name,
      columns,
      fks: fks.map((f) => ({ from: f.from, table: f.table, to: f.to ?? "id" })),
      pk: cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name),
    });
  }
  return meta;
}

export function getStore(): Store {
  if (g.__aurafoodDb) return g.__aurafoodDb;

  const file = dbFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });

  const sqlite = process.getBuiltinModule?.("node:sqlite") as
    | { DatabaseSync: new (file: string) => DatabaseSync }
    | undefined;
  if (!sqlite) {
    throw new Error("Este Node no trae node:sqlite. Instala Node 22.13 o superior.");
  }
  const db = new sqlite.DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA_SQL);
  for (const m of COLUMN_MIGRATIONS) {
    const cols = db.prepare(`PRAGMA table_info("${m.table}")`).all() as { name: string }[];
    if (!cols.some((c) => c.name === m.column)) {
      db.exec(`ALTER TABLE "${m.table}" ADD COLUMN "${m.column}" ${m.ddl}`);
    }
  }
  db.exec(`CREATE TABLE IF NOT EXISTS _meta (key TEXT PRIMARY KEY, value TEXT)`);
  db.prepare(`INSERT INTO _meta (key, value) VALUES ('schema_version', ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(String(SCHEMA_VERSION));

  // Órdenes anteriores a paid_at: las del POS y las QR con turno ya están cobradas
  db.exec(`UPDATE orders SET paid_at = COALESCE(updated_at, created_at)
           WHERE paid_at IS NULL AND status <> 'cancelled' AND (source <> 'qr' OR shift_id IS NOT NULL)`);

  // Mesas sin código de QR: se les asigna uno
  const noToken = db.prepare(`SELECT id FROM floor_tables WHERE qr_token IS NULL OR qr_token = ''`).all() as { id: string }[];
  for (const t of noToken) db.prepare(`UPDATE floor_tables SET qr_token = ? WHERE id = ?`).run(newTableToken(), t.id);

  // PIN de gerente antiguo en texto plano (settings.manager_pin) → manager_pins cifrado
  const plain = db.prepare(`SELECT restaurant_id, manager_pin FROM settings WHERE manager_pin IS NOT NULL AND manager_pin <> ''`).all() as { restaurant_id: string; manager_pin: string }[];
  for (const r of plain) {
    if (r.restaurant_id && /^\d{4,6}$/.test(String(r.manager_pin))) {
      db.prepare(`INSERT INTO manager_pins (restaurant_id, pin_hash) VALUES (?, ?) ON CONFLICT(restaurant_id) DO NOTHING`)
        .run(r.restaurant_id, hashPassword(String(r.manager_pin)));
    }
  }
  if (plain.length) db.exec(`UPDATE settings SET manager_pin = NULL`);

  seedIfEmpty(db, path.dirname(file));

  const store: Store = { db, meta: loadMeta(db), file };
  g.__aurafoodDb = store;
  return store;
}

export function db(): DatabaseSync {
  return getStore().db;
}

export function tableMeta(table: string): TableMeta | undefined {
  return getStore().meta.get(table);
}

export function nowIso(): string {
  return new Date().toISOString();
}

/** Ejecuta fn dentro de una transacción (BEGIN IMMEDIATE para escrituras atómicas). */
let txDepth = 0;
export function tx<T>(fn: () => T): T {
  if (txDepth > 0) return fn(); // ya estamos dentro de una transacción
  const d = db();
  d.exec("BEGIN IMMEDIATE");
  txDepth++;
  try {
    const r = fn();
    d.exec("COMMIT");
    return r;
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  } finally {
    txDepth--;
  }
}
