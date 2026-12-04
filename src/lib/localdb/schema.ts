// ============================================================
// Esquema SQLite local de AuraFood.
//
// Reconstruido a partir de los supabase-*.sql del repo + los tipos
// de src/lib/types.ts (las tablas base orders, products, categories,
// floor_tables, cash_movements y ncf_sequences no tenían SQL en el
// repo).
//
// Convenciones de tipos declarados (el motor los lee con
// PRAGMA table_info para convertir valores):
//   BOOLEAN    → se guarda 0/1, se devuelve true/false
//   JSON       → se guarda texto JSON, se devuelve objeto
//   JSONARRAY  → igual que JSON (equivale a text[] de Postgres)
//   Fechas     → TEXT ISO-8601 (UTC, con 'Z'), igual que Supabase
// ============================================================

const NOW = `(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;
const TENANT = `restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE`;

export const SCHEMA_VERSION = 2;

/**
 * Columnas añadidas después de la primera versión. Se aplican con
 * ALTER TABLE a las bases ya existentes (CREATE TABLE IF NOT EXISTS
 * no modifica tablas que ya están creadas).
 */
export const COLUMN_MIGRATIONS: { table: string; column: string; ddl: string }[] = [
  { table: "orders", column: "payment_details", ddl: "JSON" },
  { table: "ingredients", column: "yield_pct", ddl: "REAL DEFAULT 100" },
  { table: "shifts", column: "closing_breakdown", ddl: "JSON" },
  { table: "shifts", column: "closed_by_name", ddl: "TEXT" },
  { table: "ingredients", column: "purchase_unit", ddl: "TEXT" },
  { table: "ingredients", column: "purchase_factor", ddl: "REAL DEFAULT 1" },
  { table: "ingredients", column: "is_prep", ddl: "BOOLEAN DEFAULT 0" },
  { table: "ingredients", column: "batch_yield", ddl: "REAL" },
  // Cobro separado del estado de cocina: paid_at = cuándo se cobró;
  // invoice_order_id = orden que lleva la factura cuando se cobra una mesa junta
  { table: "orders", column: "paid_at", ddl: "TEXT" },
  { table: "orders", column: "invoice_order_id", ddl: "TEXT" },
  // QR por mesa con código propio (no adivinable) y opción de exigirlo
  { table: "floor_tables", column: "qr_token", ddl: "TEXT" },
  { table: "settings", column: "qr_require_table", ddl: "BOOLEAN DEFAULT 0" },
];

export const SCHEMA_SQL = `
-- ── Auth interna (no accesible desde /api/local/query) ─────────
CREATE TABLE IF NOT EXISTS users (
  id              TEXT PRIMARY KEY,
  email           TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash   TEXT NOT NULL,
  user_metadata   JSON DEFAULT '{}',
  created_at      TEXT DEFAULT ${NOW},
  updated_at      TEXT DEFAULT ${NOW},
  last_sign_in_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT DEFAULT ${NOW},
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);

-- ── SaaS ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS restaurants (
  id             TEXT PRIMARY KEY,
  slug           TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 3 AND 40),
  name           TEXT NOT NULL,
  owner_id       TEXT REFERENCES users(id) ON DELETE SET NULL,
  plan           TEXT NOT NULL DEFAULT 'trial' CHECK (plan IN ('trial','free','pro','enterprise')),
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','past_due','suspended','cancelled')),
  trial_ends_at  TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now','+14 days')),
  internal_notes TEXT,
  created_at     TEXT DEFAULT ${NOW},
  updated_at     TEXT DEFAULT ${NOW}
);

CREATE TABLE IF NOT EXISTS profiles (
  id            TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  role          TEXT NOT NULL DEFAULT 'cashier' CHECK (role IN ('super_admin','admin','cashier','kitchen')),
  display_name  TEXT,
  restaurant_id TEXT REFERENCES restaurants(id) ON DELETE CASCADE,
  created_at    TEXT DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_profiles_restaurant ON profiles (restaurant_id);

CREATE TABLE IF NOT EXISTS announcements (
  id         TEXT PRIMARY KEY,
  message    TEXT NOT NULL,
  type       TEXT NOT NULL DEFAULT 'info' CHECK (type IN ('info','warning','maintenance','success')),
  active     BOOLEAN NOT NULL DEFAULT 1,
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL
);

-- ── Configuración del restaurante ─────────────────────────────
CREATE TABLE IF NOT EXISTS settings (
  id                          INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id               TEXT NOT NULL UNIQUE REFERENCES restaurants(id) ON DELETE CASCADE,
  restaurant_name             TEXT DEFAULT 'Mi Restaurante',
  logo_url                    TEXT,
  favicon_url                 TEXT,
  address                     TEXT,
  phone                       TEXT,
  rfc                         TEXT,
  tax_enabled                 BOOLEAN DEFAULT 0,
  tax_rate                    REAL DEFAULT 18,
  tax_label                   TEXT DEFAULT 'ITBIS',
  tax_inclusive               BOOLEAN DEFAULT 1,
  auto_print_kitchen          BOOLEAN DEFAULT 0,
  enable_online_payment       BOOLEAN DEFAULT 0,
  enable_qr_tip               BOOLEAN DEFAULT 0,
  enable_qr_ordering          BOOLEAN DEFAULT 1,
  loyalty_enabled             BOOLEAN DEFAULT 0,
  loyalty_points_per_currency REAL DEFAULT 1,
  manager_pin                 TEXT,
  rnc                         TEXT,
  razon_social                TEXT,
  ncf_default_type            TEXT DEFAULT 'B02',
  updated_at                  TEXT DEFAULT ${NOW}
);

CREATE TABLE IF NOT EXISTS locations (
  id         TEXT PRIMARY KEY,
  ${TENANT},
  name       TEXT NOT NULL,
  address    TEXT,
  phone      TEXT,
  active     BOOLEAN DEFAULT 1,
  created_at TEXT DEFAULT ${NOW}
);

CREATE TABLE IF NOT EXISTS floor_tables (
  id         TEXT PRIMARY KEY,
  ${TENANT},
  name       TEXT NOT NULL,
  zone       TEXT DEFAULT 'Principal',
  seats      INTEGER DEFAULT 4,
  x          REAL DEFAULT 0,
  y          REAL DEFAULT 0,
  shape      TEXT DEFAULT 'square',
  active     BOOLEAN DEFAULT 1,
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT ${NOW}
);

-- ── Menú ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS categories (
  id          TEXT PRIMARY KEY,
  ${TENANT},
  name        TEXT NOT NULL,
  description TEXT,
  image_url   TEXT,
  sort_order  INTEGER DEFAULT 0,
  active      BOOLEAN DEFAULT 1,
  created_at  TEXT DEFAULT ${NOW}
);

CREATE TABLE IF NOT EXISTS products (
  id             TEXT PRIMARY KEY,
  ${TENANT},
  category_id    TEXT REFERENCES categories(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  description    TEXT,
  price          REAL NOT NULL DEFAULT 0,
  cost           REAL DEFAULT 0,
  image_url      TEXT,
  available      BOOLEAN DEFAULT 1,
  featured       BOOLEAN DEFAULT 0,
  sort_order     INTEGER DEFAULT 0,
  stock          INTEGER,
  track_stock    BOOLEAN DEFAULT 0,
  tags           JSONARRAY DEFAULT '[]',
  allergens      TEXT,
  calories       INTEGER,
  portion_size   TEXT,
  name_en        TEXT,
  description_en TEXT,
  created_at     TEXT DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_products_category ON products (category_id);

CREATE TABLE IF NOT EXISTS modifier_groups (
  id         TEXT PRIMARY KEY,
  ${TENANT},
  name       TEXT NOT NULL,
  required   BOOLEAN DEFAULT 0,
  max_select INTEGER DEFAULT 1,
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT ${NOW}
);

CREATE TABLE IF NOT EXISTS modifiers (
  id         TEXT PRIMARY KEY,
  ${TENANT},
  group_id   TEXT NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  price      REAL DEFAULT 0,
  available  BOOLEAN DEFAULT 1,
  sort_order INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS product_modifier_groups (
  ${TENANT},
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  group_id   TEXT NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, group_id)
);

CREATE TABLE IF NOT EXISTS combos (
  id          TEXT PRIMARY KEY,
  ${TENANT},
  name        TEXT NOT NULL,
  description TEXT,
  price       REAL NOT NULL DEFAULT 0,
  image_url   TEXT,
  featured    BOOLEAN DEFAULT 0,
  available   BOOLEAN DEFAULT 1,
  sort_order  INTEGER DEFAULT 0,
  created_at  TEXT DEFAULT ${NOW}
);

CREATE TABLE IF NOT EXISTS combo_items (
  id           TEXT PRIMARY KEY,
  ${TENANT},
  combo_id     TEXT NOT NULL REFERENCES combos(id) ON DELETE CASCADE,
  product_id   TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  product_name TEXT NOT NULL,
  quantity     INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_combo_items_combo ON combo_items (combo_id);

-- ── Inventario ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ingredients (
  id            TEXT PRIMARY KEY,
  ${TENANT},
  name          TEXT NOT NULL,
  unit          TEXT NOT NULL DEFAULT 'pza',
  stock         REAL DEFAULT 0,
  min_stock     REAL DEFAULT 0,
  cost_per_unit REAL DEFAULT 0,
  yield_pct       REAL DEFAULT 100,
  purchase_unit   TEXT,
  purchase_factor REAL DEFAULT 1,
  is_prep         BOOLEAN DEFAULT 0,
  batch_yield     REAL,
  created_at    TEXT DEFAULT ${NOW}
);

-- Componentes de una preparación (sub-receta): cantidades netas por lote
CREATE TABLE IF NOT EXISTS prep_components (
  id           TEXT PRIMARY KEY,
  ${TENANT},
  prep_id      TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  component_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  quantity     REAL NOT NULL DEFAULT 1,
  created_at   TEXT DEFAULT ${NOW},
  UNIQUE (prep_id, component_id)
);

CREATE TABLE IF NOT EXISTS product_recipes (
  id            TEXT PRIMARY KEY,
  ${TENANT},
  product_id    TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  quantity      REAL NOT NULL DEFAULT 1,
  created_at    TEXT DEFAULT ${NOW},
  UNIQUE (product_id, ingredient_id)
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id            TEXT PRIMARY KEY,
  ${TENANT},
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  type          TEXT NOT NULL CHECK (type IN ('sale','purchase','adjustment','waste')),
  quantity      REAL NOT NULL,
  reference_id  TEXT,
  notes         TEXT,
  created_at    TEXT DEFAULT ${NOW}
);

-- ── Clientes y caja ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS customers (
  id             TEXT PRIMARY KEY,
  ${TENANT},
  phone          TEXT,
  name           TEXT,
  total_orders   INTEGER DEFAULT 0,
  total_spent    REAL DEFAULT 0,
  loyalty_points REAL DEFAULT 0,
  last_visit     TEXT,
  created_at     TEXT DEFAULT ${NOW},
  UNIQUE (restaurant_id, phone)
);

CREATE TABLE IF NOT EXISTS shifts (
  id              TEXT PRIMARY KEY,
  ${TENANT},
  user_id         TEXT REFERENCES users(id) ON DELETE SET NULL,
  user_name       TEXT,
  opened_at       TEXT DEFAULT ${NOW},
  closed_at       TEXT,
  opening_cash    REAL DEFAULT 0,
  closing_cash    REAL,
  expected_cash   REAL,
  cash_difference REAL,
  total_sales     REAL DEFAULT 0,
  total_orders    INTEGER DEFAULT 0,
  total_cancelled INTEGER DEFAULT 0,
  notes           TEXT,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  closing_breakdown JSON,
  closed_by_name  TEXT
);

-- Códigos de cajero (PIN cifrado). Tabla privada: solo por RPC.
CREATE TABLE IF NOT EXISTS staff_pins (
  user_id       TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  pin_hash      TEXT NOT NULL,
  updated_at    TEXT DEFAULT ${NOW}
);

-- Llamadas desde la mesa (menú QR): llamar al mesero o pedir la cuenta
CREATE TABLE IF NOT EXISTS service_calls (
  id               TEXT PRIMARY KEY,
  ${TENANT},
  table_label      TEXT NOT NULL,
  kind             TEXT NOT NULL DEFAULT 'waiter',
  order_id         TEXT REFERENCES orders(id) ON DELETE SET NULL,
  status           TEXT NOT NULL DEFAULT 'open',
  created_at       TEXT DEFAULT ${NOW},
  attended_at      TEXT,
  attended_by_name TEXT
);
CREATE INDEX IF NOT EXISTS idx_service_calls_open ON service_calls (restaurant_id, status);

-- Impresoras térmicas de red (ESC/POS por TCP, puerto 9100)
CREATE TABLE IF NOT EXISTS printers (
  id            TEXT PRIMARY KEY,
  ${TENANT},
  name          TEXT NOT NULL,
  host          TEXT NOT NULL,
  port          INTEGER NOT NULL DEFAULT 9100,
  paper_width   INTEGER NOT NULL DEFAULT 80,
  prints_receipts BOOLEAN DEFAULT 0,
  prints_kitchen  BOOLEAN DEFAULT 1,
  category_ids  JSON,
  open_drawer   BOOLEAN DEFAULT 0,
  beep          BOOLEAN DEFAULT 0,
  active        BOOLEAN DEFAULT 1,
  created_at    TEXT DEFAULT ${NOW}
);

-- Cola de impresión: cada comanda/factura queda registrada y se reintenta si falla
CREATE TABLE IF NOT EXISTS print_jobs (
  id           TEXT PRIMARY KEY,
  ${TENANT},
  printer_id   TEXT REFERENCES printers(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL,
  order_id     TEXT REFERENCES orders(id) ON DELETE SET NULL,
  label        TEXT,
  payload      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'queued',
  attempts     INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT,
  created_at   TEXT DEFAULT ${NOW},
  printed_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_print_jobs_status ON print_jobs (restaurant_id, status);
CREATE INDEX IF NOT EXISTS idx_print_jobs_order ON print_jobs (order_id, kind);

-- PIN del gerente (cifrado), uno por restaurante. Tabla privada: solo por RPC.
CREATE TABLE IF NOT EXISTS manager_pins (
  restaurant_id TEXT PRIMARY KEY REFERENCES restaurants(id) ON DELETE CASCADE,
  pin_hash      TEXT NOT NULL,
  updated_at    TEXT DEFAULT ${NOW}
);

-- Cierre del día (reporte Z): foto inmutable de los totales
CREATE TABLE IF NOT EXISTS day_closures (
  id             TEXT PRIMARY KEY,
  ${TENANT},
  business_date  TEXT NOT NULL,
  report         JSON NOT NULL,
  notes          TEXT,
  closed_by      TEXT,
  closed_by_name TEXT,
  created_at     TEXT DEFAULT ${NOW},
  UNIQUE (restaurant_id, business_date)
);

CREATE TABLE IF NOT EXISTS cash_movements (
  id              TEXT PRIMARY KEY,
  ${TENANT},
  shift_id        TEXT NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
  type            TEXT NOT NULL CHECK (type IN ('in','out')),
  amount          REAL NOT NULL,
  reason          TEXT,
  created_by      TEXT,
  created_by_name TEXT,
  created_at      TEXT DEFAULT ${NOW}
);

-- ── Órdenes ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS orders (
  id                    TEXT PRIMARY KEY,
  ${TENANT},
  order_number          INTEGER,
  customer_name         TEXT,
  customer_table        TEXT,
  customer_phone        TEXT,
  customer_id           TEXT REFERENCES customers(id) ON DELETE SET NULL,
  status                TEXT NOT NULL DEFAULT 'pending',
  total                 REAL DEFAULT 0,
  subtotal              REAL DEFAULT 0,
  discount_percent      REAL DEFAULT 0,
  discount_amount       REAL DEFAULT 0,
  tip                   REAL DEFAULT 0,
  payment_method        TEXT DEFAULT 'cash',
  payment_details       JSON,
  order_type            TEXT DEFAULT 'dine_in',
  notes                 TEXT,
  cancel_reason         TEXT,
  cancelled_by          TEXT,
  source                TEXT NOT NULL DEFAULT 'pos',
  location_id           TEXT REFERENCES locations(id) ON DELETE SET NULL,
  shift_id              TEXT REFERENCES shifts(id) ON DELETE SET NULL,
  refunded_amount       REAL DEFAULT 0,
  refunded_at           TEXT,
  ncf                   TEXT,
  ncf_type              TEXT,
  ncf_issued_at         TEXT,
  customer_rnc          TEXT,
  customer_razon_social TEXT,
  customer_doc_type     TEXT,
  created_at            TEXT DEFAULT ${NOW},
  updated_at            TEXT DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_orders_restaurant_created ON orders (restaurant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (restaurant_id, status);

CREATE TABLE IF NOT EXISTS order_items (
  id           TEXT PRIMARY KEY,
  ${TENANT},
  order_id     TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id   TEXT REFERENCES products(id) ON DELETE SET NULL,
  combo_id     TEXT REFERENCES combos(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  quantity     INTEGER NOT NULL DEFAULT 1,
  unit_price   REAL NOT NULL DEFAULT 0,
  subtotal     REAL NOT NULL DEFAULT 0,
  notes        TEXT,
  created_at   TEXT DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items (order_id);

CREATE TABLE IF NOT EXISTS refunds (
  id               TEXT PRIMARY KEY,
  ${TENANT},
  order_id         TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  amount           REAL NOT NULL,
  reason           TEXT NOT NULL,
  refund_method    TEXT NOT NULL DEFAULT 'cash' CHECK (refund_method IN ('cash','card','transfer','store_credit')),
  refunded_by      TEXT,
  refunded_by_name TEXT,
  notes            TEXT,
  created_at       TEXT DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_refunds_order ON refunds (order_id);

-- ── NCF (comprobantes fiscales DGII) ─────────────────────────
CREATE TABLE IF NOT EXISTS ncf_sequences (
  id          TEXT PRIMARY KEY,
  ${TENANT},
  tipo        TEXT NOT NULL,
  prefix      TEXT NOT NULL,
  range_start INTEGER NOT NULL DEFAULT 1,
  range_end   INTEGER NOT NULL,
  current     INTEGER NOT NULL DEFAULT 0,
  expires_at  TEXT,
  active      BOOLEAN DEFAULT 1,
  notes       TEXT,
  created_at  TEXT DEFAULT ${NOW}
);

-- ── Auditoría ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_log (
  id            TEXT PRIMARY KEY,
  restaurant_id TEXT REFERENCES restaurants(id) ON DELETE CASCADE,
  user_id       TEXT,
  user_name     TEXT,
  action        TEXT NOT NULL,
  entity        TEXT NOT NULL,
  entity_id     TEXT,
  changes       JSON,
  notes         TEXT,
  created_at    TEXT DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log (created_at);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log (entity, entity_id);

-- ── Triggers equivalentes a los de Postgres ───────────────────
-- Reembolso → acumula en la orden y la marca 'refunded' si cubre el total
CREATE TRIGGER IF NOT EXISTS trg_apply_refund AFTER INSERT ON refunds
BEGIN
  UPDATE orders SET
    status = CASE WHEN COALESCE(refunded_amount,0) + NEW.amount >= COALESCE(total,0)
                  THEN 'refunded' ELSE status END,
    refunded_amount = COALESCE(refunded_amount,0) + NEW.amount,
    refunded_at = COALESCE(refunded_at, ${NOW})
  WHERE id = NEW.order_id;
END;

-- Orden entregada → estadísticas del cliente (CRM)
CREATE TRIGGER IF NOT EXISTS trg_customer_stats_ins AFTER INSERT ON orders
WHEN NEW.customer_id IS NOT NULL AND NEW.status = 'delivered'
BEGIN
  UPDATE customers SET total_orders = total_orders + 1,
    total_spent = total_spent + COALESCE(NEW.total,0),
    last_visit = COALESCE(NEW.updated_at, ${NOW})
  WHERE id = NEW.customer_id;
END;

CREATE TRIGGER IF NOT EXISTS trg_customer_stats_upd AFTER UPDATE OF status ON orders
WHEN NEW.customer_id IS NOT NULL AND NEW.status = 'delivered' AND OLD.status IS NOT 'delivered'
BEGIN
  UPDATE customers SET total_orders = total_orders + 1,
    total_spent = total_spent + COALESCE(NEW.total,0),
    last_visit = COALESCE(NEW.updated_at, ${NOW})
  WHERE id = NEW.customer_id;
END;
`;

/** Tablas con columna restaurant_id (aislamiento por tenant). */
export const TENANT_TABLES = new Set([
  "settings", "categories", "products", "orders", "order_items", "refunds",
  "customers", "ingredients", "stock_movements", "product_recipes",
  "floor_tables", "locations", "modifier_groups", "modifiers",
  "product_modifier_groups", "combos", "combo_items", "shifts",
  "cash_movements", "audit_log", "ncf_sequences", "prep_components", "day_closures",
  "service_calls", "printers", "print_jobs",
]);

/** Catálogo: lectura pública (menú QR), escritura solo admin. */
export const CATALOG_TABLES = new Set([
  "settings", "categories", "products", "modifier_groups", "modifiers",
  "product_modifier_groups", "combos", "combo_items", "product_recipes",
]);

/** Tablas de admin (escritura solo rol admin, lectura del tenant). */
export const ADMIN_WRITE_TABLES = new Set([
  ...CATALOG_TABLES, "ncf_sequences", "locations", "floor_tables", "prep_components", "day_closures",
  "printers",
]);

/** Tablas internas: nunca accesibles por la API genérica. */
export const PRIVATE_TABLES = new Set(["users", "sessions", "_meta", "staff_pins", "manager_pins"]);

/** Tablas cuyos cambios se registran en audit_log (como en Postgres). */
export const AUDITED: Record<string, ("insert" | "update" | "delete")[]> = {
  products: ["insert", "update", "delete"],
  ingredients: ["insert", "update", "delete"],
  settings: ["insert", "update", "delete"],
  orders: ["update", "delete"],
  profiles: ["update", "delete"],
};
