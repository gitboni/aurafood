// ============================================================
// Datos iniciales de la base local. Se ejecuta una sola vez, cuando
// la base está vacía (sin restaurantes).
//
// Usuarios: por defecto se generan contraseñas aleatorias y se
// guardan en data/CREDENCIALES.txt (fuera de git). Para fijarlas,
// define LOCAL_ADMIN_EMAIL / LOCAL_ADMIN_PASSWORD en .env.local
// antes del primer arranque.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "./db";
import { hashPassword, randomPassword } from "./password";

export const DEFAULT_SLUG = "el-buen-comer";

export function seedIfEmpty(db: DatabaseSync, dataDir: string): void {
  const has = db.prepare(`SELECT COUNT(*) AS n FROM restaurants`).get();
  if (Number(has?.n ?? 0) > 0) return;

  const withDemo = process.env.LOCAL_SEED_DEMO !== "false";
  const rid = randomUUID();
  const run = (sql: string, ...p: (string | number | null)[]) => db.prepare(sql).run(...p);

  db.exec("BEGIN IMMEDIATE");
  try {
    // Otra conexión pudo sembrar mientras esperábamos el lock
    if (Number(db.prepare(`SELECT COUNT(*) AS n FROM restaurants`).get()?.n ?? 0) > 0) {
      db.exec("ROLLBACK");
      return;
    }
    run(`INSERT INTO restaurants (id, slug, name, plan, status, trial_ends_at) VALUES (?, ?, 'El Buen Comer', 'enterprise', 'active', NULL)`, rid, DEFAULT_SLUG);
    run(`INSERT INTO settings (restaurant_id, restaurant_name, tax_enabled, tax_rate, tax_label) VALUES (?, 'El Buen Comer', 1, 18, 'ITBIS')`, rid);
    run(`INSERT INTO locations (id, restaurant_id, name, address) VALUES (?, ?, 'Sucursal Principal', 'Sucursal por defecto')`, randomUUID(), rid);

    // ── Usuarios ────────────────────────────────────────────
    const creds: string[] = [];
    const mkUser = (email: string, pw: string, role: string, name: string, restaurant: string | null) => {
      const id = randomUUID();
      run(`INSERT INTO users (id, email, password_hash, user_metadata) VALUES (?, ?, ?, ?)`, id, email, hashPassword(pw), JSON.stringify({ display_name: name }));
      run(`INSERT INTO profiles (id, role, display_name, restaurant_id) VALUES (?, ?, ?, ?)`, id, role, name, restaurant);
      creds.push(`${role.padEnd(12)} ${email.padEnd(28)} ${pw}`);
      return id;
    };
    const superEmail = (process.env.LOCAL_ADMIN_EMAIL || "superadmin@aurafood.local").toLowerCase();
    const superPw = process.env.LOCAL_ADMIN_PASSWORD || randomPassword();
    const superId = mkUser(superEmail, superPw, "super_admin", "Super Admin", rid);
    run(`UPDATE restaurants SET owner_id = ? WHERE id = ?`, superId, rid);
    if (withDemo) {
      mkUser("admin@aurafood.local", randomPassword(), "admin", "Administrador", rid);
      mkUser("caja@aurafood.local", randomPassword(), "cashier", "Cajero", rid);
      mkUser("cocina@aurafood.local", randomPassword(), "kitchen", "Cocina", rid);
    }

    if (withDemo) seedDemoMenu(run, rid);

    db.exec("COMMIT");

    const file = path.join(dataDir, "CREDENCIALES.txt");
    fs.writeFileSync(
      file,
      [
        "AuraFood — usuarios iniciales de la base local (SQLite)",
        `Creado: ${new Date().toISOString()}`,
        "Cambia estas contraseñas desde Super-admin → Usuarios y borra este archivo.",
        "",
        "ROL          EMAIL                        CONTRASEÑA",
        ...creds,
        "",
      ].join("\n"),
      "utf8"
    );
    console.log(`[aurafood] Base local creada. Usuarios iniciales en ${file}`);
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

function seedDemoMenu(run: (sql: string, ...p: (string | number | null)[]) => unknown, rid: string) {
  const cat = (name: string, order: number) => {
    const id = randomUUID();
    run(`INSERT INTO categories (id, restaurant_id, name, sort_order) VALUES (?, ?, ?, ?)`, id, rid, name, order);
    return id;
  };
  const prod = (category: string, name: string, price: number, cost: number, img: string | null, order: number, featured = 0) => {
    const id = randomUUID();
    run(
      `INSERT INTO products (id, restaurant_id, category_id, name, price, cost, image_url, sort_order, featured) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, rid, category, name, price, cost, img, order, featured
    );
    return id;
  };

  const burgers = cat("Hamburguesas", 1);
  const starters = cat("Entradas", 2);
  const drinks = cat("Bebidas", 3);
  const desserts = cat("Postres", 4);

  const clasica = prod(burgers, "Hamburguesa clásica", 350, 140, "/demo-images/hamburguesa.jpg", 1, 1);
  prod(burgers, "Hamburguesa doble", 480, 200, "/demo-images/hamburguesa.jpg", 2);
  const papas = prod(starters, "Papas fritas", 150, 40, null, 1); // public/demo-images/papas.jpg del repo no es una imagen válida
  prod(starters, "Alitas BBQ (8 u.)", 390, 160, "/demo-images/alitas.jpg", 2, 1);
  prod(drinks, "Refresco", 80, 25, "/demo-images/bebida.jpg", 1);
  prod(drinks, "Jugo natural", 120, 35, "/demo-images/bebida.jpg", 2);
  prod(desserts, "Brownie con helado", 220, 70, "/demo-images/postre.jpg", 1);

  // Inventario + recetas (para probar el descuento de stock)
  const ing = (name: string, unit: string, stock: number, min: number, cost: number) => {
    const id = randomUUID();
    run(`INSERT INTO ingredients (id, restaurant_id, name, unit, stock, min_stock, cost_per_unit) VALUES (?, ?, ?, ?, ?, ?, ?)`, id, rid, name, unit, stock, min, cost);
    return id;
  };
  const pan = ing("Pan de hamburguesa", "pza", 60, 10, 15);
  const carne = ing("Carne molida", "g", 9000, 1500, 0.45);
  const papa = ing("Papa", "g", 12000, 2000, 0.06);
  const recipe = (p: string, i: string, q: number) =>
    run(`INSERT INTO product_recipes (id, restaurant_id, product_id, ingredient_id, quantity) VALUES (?, ?, ?, ?, ?)`, randomUUID(), rid, p, i, q);
  recipe(clasica, pan, 1);
  recipe(clasica, carne, 150);
  recipe(papas, papa, 200);

  // Modificadores
  const grp = randomUUID();
  run(`INSERT INTO modifier_groups (id, restaurant_id, name, required, max_select) VALUES (?, ?, 'Término de la carne', 1, 1)`, grp, rid);
  ["Medio", "Tres cuartos", "Bien cocida"].forEach((m, i) =>
    run(`INSERT INTO modifiers (id, restaurant_id, group_id, name, sort_order) VALUES (?, ?, ?, ?, ?)`, randomUUID(), rid, grp, m, i)
  );
  run(`INSERT INTO product_modifier_groups (restaurant_id, product_id, group_id) VALUES (?, ?, ?)`, rid, clasica, grp);

  // Mesas
  for (let i = 1; i <= 6; i++) {
    run(
      `INSERT INTO floor_tables (id, restaurant_id, name, zone, seats, x, y, sort_order) VALUES (?, ?, ?, 'Salón', 4, ?, ?, ?)`,
      randomUUID(), rid, `Mesa ${i}`, ((i - 1) % 3) * 160 + 40, Math.floor((i - 1) / 3) * 160 + 40, i
    );
  }

  // Secuencia NCF de prueba (Consumidor Final)
  run(
    `INSERT INTO ncf_sequences (id, restaurant_id, tipo, prefix, range_start, range_end, current, notes) VALUES (?, ?, 'B02', 'B02', 1, 500, 0, 'Secuencia de prueba (local)')`,
    randomUUID(), rid
  );
}
