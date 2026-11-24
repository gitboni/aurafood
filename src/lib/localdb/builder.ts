// ============================================================
// Query builder compatible (subconjunto) con supabase-js.
//
// Es isomórfico: no importa nada de Node. Acumula la consulta en
// un `QuerySpec` serializable y, al hacer `await`, se lo pasa a un
// executor: en el navegador hace fetch a /api/local/query, en el
// servidor llama al motor SQLite directamente.
// ============================================================

export type FilterOp =
  | "eq" | "neq" | "gt" | "gte" | "lt" | "lte"
  | "in" | "is" | "like" | "ilike";

export type Filter = { col: string; op: FilterOp; value: unknown };

export type QueryAction = "select" | "insert" | "update" | "upsert" | "delete";

export type QuerySpec = {
  table: string;
  action: QueryAction;
  columns?: string;            // select("...") de la consulta o del returning
  returning?: boolean;         // .select() después de insert/update/...
  values?: Record<string, unknown> | Record<string, unknown>[];
  filters: Filter[];
  order: { col: string; ascending: boolean; nullsFirst?: boolean }[];
  limit?: number;
  offset?: number;
  single?: "single" | "maybe";
  count?: "exact";
  head?: boolean;
  onConflict?: string;
  ignoreDuplicates?: boolean;
};

export type DbError = { message: string; code?: string; details?: string | null; hint?: string | null };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DbResult<T = any> = {
  data: T | null;
  error: DbError | null;
  count: number | null;
  status: number;
  statusText: string;
};

export type Executor = (spec: QuerySpec) => Promise<DbResult>;

/* eslint-disable @typescript-eslint/no-explicit-any */
export class QueryBuilder<T = any> implements PromiseLike<DbResult<T>> {
  private spec: QuerySpec;
  constructor(table: string, private exec: Executor) {
    this.spec = { table, action: "select", filters: [], order: [] };
  }

  // ── Acciones ─────────────────────────────────────────────
  select(columns = "*", opts?: { count?: "exact" | "planned" | "estimated"; head?: boolean }): this {
    if (this.spec.action === "select") {
      this.spec.columns = columns;
    } else {
      this.spec.returning = true;
      this.spec.columns = columns;
    }
    if (opts?.count) this.spec.count = "exact";
    if (opts?.head) this.spec.head = true;
    return this;
  }
  insert(values: any): this {
    this.spec.action = "insert";
    this.spec.values = values;
    return this;
  }
  upsert(values: any, opts?: { onConflict?: string; ignoreDuplicates?: boolean }): this {
    this.spec.action = "upsert";
    this.spec.values = values;
    this.spec.onConflict = opts?.onConflict;
    this.spec.ignoreDuplicates = opts?.ignoreDuplicates;
    return this;
  }
  update(values: any): this {
    this.spec.action = "update";
    this.spec.values = values;
    return this;
  }
  delete(): this {
    this.spec.action = "delete";
    return this;
  }

  // ── Filtros ──────────────────────────────────────────────
  private f(col: string, op: FilterOp, value: unknown): this {
    this.spec.filters.push({ col, op, value });
    return this;
  }
  eq(col: string, v: unknown) { return this.f(col, "eq", v); }
  neq(col: string, v: unknown) { return this.f(col, "neq", v); }
  gt(col: string, v: unknown) { return this.f(col, "gt", v); }
  gte(col: string, v: unknown) { return this.f(col, "gte", v); }
  lt(col: string, v: unknown) { return this.f(col, "lt", v); }
  lte(col: string, v: unknown) { return this.f(col, "lte", v); }
  in(col: string, v: readonly unknown[]) { return this.f(col, "in", [...v]); }
  is(col: string, v: null | boolean) { return this.f(col, "is", v); }
  like(col: string, v: string) { return this.f(col, "like", v); }
  ilike(col: string, v: string) { return this.f(col, "ilike", v); }
  match(obj: Record<string, unknown>) {
    for (const [k, v] of Object.entries(obj)) this.f(k, "eq", v);
    return this;
  }
  filter(col: string, op: string, v: unknown) {
    return this.f(col, op as FilterOp, v);
  }

  // ── Modificadores ────────────────────────────────────────
  order(col: string, opts?: { ascending?: boolean; nullsFirst?: boolean }) {
    this.spec.order.push({ col, ascending: opts?.ascending ?? true, nullsFirst: opts?.nullsFirst });
    return this;
  }
  limit(n: number) { this.spec.limit = n; return this; }
  range(from: number, to: number) {
    this.spec.offset = from;
    this.spec.limit = to - from + 1;
    return this;
  }
  single(): PromiseLike<DbResult<any>> & this { this.spec.single = "single"; return this as any; }
  maybeSingle(): PromiseLike<DbResult<any>> & this { this.spec.single = "maybe"; return this as any; }

  // ── Ejecución ────────────────────────────────────────────
  then<R1 = DbResult<T>, R2 = never>(
    onfulfilled?: ((value: DbResult<T>) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: any) => R2 | PromiseLike<R2>) | null
  ): Promise<R1 | R2> {
    return this.exec(this.spec)
      .catch((e): DbResult => ({
        data: null,
        error: { message: e instanceof Error ? e.message : String(e), code: "NETWORK" },
        count: null,
        status: 0,
        statusText: "error",
      }))
      .then(onfulfilled as any, onrejected as any);
  }
}

export function okResult<T>(data: T, count: number | null = null, status = 200): DbResult<T> {
  return { data, error: null, count, status, statusText: "OK" };
}

export function errResult(message: string, code = "LOCAL", status = 400): DbResult<null> {
  return { data: null, error: { message, code, details: null, hint: null }, count: null, status, statusText: "error" };
}
