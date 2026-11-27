"use client";

// ============================================================
// Producción: recetas con rendimiento y costo, preparaciones por
// lotes y conteo físico de inventario (teórico vs real).
// ============================================================

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle, CheckCircle2, ClipboardCheck, CookingPot, Factory, Loader2, Plus, RefreshCw, Search, Trash2, UtensilsCrossed,
} from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { useTenantId } from "@/lib/tenant-client";
import type { Ingredient, PrepComponent, Product, ProductRecipe } from "@/lib/types";
import {
  countVariance, foodCost, grossQty, lineCost, planProduction, recipeCost, weightedAverageCost, yieldOf,
  type CostIngredient,
} from "@/lib/production";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";

const money = (n: number) => `$${(Number(n) || 0).toFixed(2)}`;
const qtyFmt = (n: number) => (Math.round((Number(n) || 0) * 1000) / 1000).toLocaleString("es");

function fcTone(pct: number | null) {
  if (pct == null) return "text-muted-foreground";
  if (pct <= 30) return "text-success";
  if (pct <= 40) return "text-warning";
  return "text-destructive";
}

export default function ProductionPage() {
  const supabase = createClient();
  const { tenantId } = useTenantId();
  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState<Product[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [recipes, setRecipes] = useState<ProductRecipe[]>([]);
  const [components, setComponents] = useState<PrepComponent[]>([]);
  const [prepTableMissing, setPrepTableMissing] = useState(false);

  async function load() {
    if (!tenantId) return;
    const [p, i, r, c] = await Promise.all([
      supabase.from("products").select("*").eq("restaurant_id", tenantId).order("name"),
      supabase.from("ingredients").select("*").eq("restaurant_id", tenantId).order("name"),
      supabase.from("product_recipes").select("*").eq("restaurant_id", tenantId),
      supabase.from("prep_components").select("*").eq("restaurant_id", tenantId),
    ]);
    setProducts((p.data ?? []) as Product[]);
    setIngredients((i.data ?? []) as Ingredient[]);
    setRecipes((r.data ?? []) as ProductRecipe[]);
    setComponents((c.data ?? []) as PrepComponent[]);
    setPrepTableMissing(!!c.error);
    setLoading(false);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  const byId = useMemo(() => new Map(ingredients.map((i) => [i.id, i as Ingredient & CostIngredient])), [ingredients]);

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-14 lg:top-0 z-20 flex flex-wrap items-center gap-3 border-b bg-background/85 px-6 py-4 backdrop-blur supports-[backdrop-filter]:bg-background/70">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><Factory className="h-[18px] w-[18px]" /></span>
        <div>
          <h1 className="font-display text-2xl font-medium tracking-tight">Producción</h1>
          <p className="text-xs text-muted-foreground">Recetas, rendimientos, preparaciones y conteo físico</p>
        </div>
        <div className="flex-1" />
        <Button variant="outline" size="sm" onClick={() => { setLoading(true); load(); }}>
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Actualizar
        </Button>
      </header>

      <main className="mx-auto max-w-6xl p-6">
        {loading ? (
          <div className="flex h-60 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
        ) : (
          <Tabs defaultValue="recipes">
            <TabsList>
              <TabsTrigger value="recipes"><UtensilsCrossed className="mr-1.5 h-4 w-4" /> Recetas</TabsTrigger>
              <TabsTrigger value="preps"><CookingPot className="mr-1.5 h-4 w-4" /> Preparaciones</TabsTrigger>
              <TabsTrigger value="count"><ClipboardCheck className="mr-1.5 h-4 w-4" /> Conteo físico</TabsTrigger>
            </TabsList>
            <TabsContent value="recipes" className="mt-5">
              <RecipesTab products={products} ingredients={ingredients} recipes={recipes} byId={byId} tenantId={tenantId!} reload={load} />
            </TabsContent>
            <TabsContent value="preps" className="mt-5">
              <PrepsTab ingredients={ingredients} components={components} byId={byId} tenantId={tenantId!} reload={load} missing={prepTableMissing} />
            </TabsContent>
            <TabsContent value="count" className="mt-5">
              <CountTab ingredients={ingredients} tenantId={tenantId!} reload={load} />
            </TabsContent>
          </Tabs>
        )}
      </main>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Recetas (escandallos)
// ─────────────────────────────────────────────────────────────
function RecipesTab({
  products, ingredients, recipes, byId, tenantId, reload,
}: {
  products: Product[]; ingredients: Ingredient[]; recipes: ProductRecipe[];
  byId: Map<string, Ingredient & CostIngredient>; tenantId: string; reload: () => Promise<void>;
}) {
  const supabase = createClient();
  const [editing, setEditing] = useState<Product | null>(null);
  const [search, setSearch] = useState("");
  const [syncing, setSyncing] = useState(false);

  const rows = useMemo(() => products.map((p) => {
    const lines = recipes.filter((r) => r.product_id === p.id);
    const cost = recipeCost(lines, byId);
    const fc = foodCost(cost, p.price);
    const outdated = lines.length > 0 && Math.abs(cost - (Number(p.cost) || 0)) > 0.009;
    return { p, lines, cost, ...fc, outdated };
  }), [products, recipes, byId]);

  const withRecipe = rows.filter((r) => r.lines.length > 0);
  const outdated = rows.filter((r) => r.outdated);
  const avgFc = withRecipe.length
    ? withRecipe.reduce((s, r) => s + (r.foodCostPct ?? 0), 0) / withRecipe.length
    : null;
  const shown = rows.filter((r) => !search || r.p.name.toLowerCase().includes(search.toLowerCase()));

  async function syncAll() {
    setSyncing(true);
    for (const r of outdated) {
      await supabase.from("products").update({ cost: r.cost }).eq("id", r.p.id).eq("restaurant_id", tenantId);
    }
    setSyncing(false);
    toast.success(`Costo actualizado en ${outdated.length} producto${outdated.length === 1 ? "" : "s"}`);
    reload();
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Con receta" value={`${withRecipe.length} / ${rows.length}`} hint={rows.length - withRecipe.length > 0 ? `${rows.length - withRecipe.length} sin receta` : "Todos tienen receta"} />
        <Kpi label="Costo de alimentos medio" value={avgFc != null ? `${avgFc.toFixed(1)} %` : "—"} tone={fcTone(avgFc)} hint="Objetivo habitual: 28–35 %" />
        <Kpi label="Costos desactualizados" value={String(outdated.length)} tone={outdated.length ? "text-warning" : "text-success"} hint="Costo guardado ≠ costo de receta" />
        <div className="flex items-center rounded-xl border bg-card p-4">
          <Button className="w-full" disabled={!outdated.length || syncing} onClick={syncAll}>
            {syncing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
            Actualizar costos
          </Button>
        </div>
      </div>

      <div className="relative max-w-sm">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-9" placeholder="Buscar producto…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 font-semibold">Producto</th>
              <th className="px-3 py-2.5 text-right font-semibold">Precio</th>
              <th className="px-3 py-2.5 text-right font-semibold">Costo receta</th>
              <th className="px-3 py-2.5 text-right font-semibold">% costo</th>
              <th className="px-3 py-2.5 text-right font-semibold">Margen</th>
              <th className="px-4 py-2.5 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {shown.map((r) => (
              <tr key={r.p.id} className="cursor-pointer transition-colors hover:bg-muted/40" onClick={() => setEditing(r.p)}>
                <td className="px-4 py-2.5 font-medium">{r.p.name}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{money(r.p.price)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{r.lines.length ? money(r.cost) : "—"}</td>
                <td className={`px-3 py-2.5 text-right font-semibold tabular-nums ${fcTone(r.lines.length ? r.foodCostPct : null)}`}>
                  {r.lines.length && r.foodCostPct != null ? `${r.foodCostPct.toFixed(1)} %` : "—"}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{r.lines.length ? money(r.margin) : "—"}</td>
                <td className="px-4 py-2.5">
                  {!r.lines.length ? (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">Sin receta</span>
                  ) : r.outdated ? (
                    <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning-foreground dark:text-warning">Costo guardado {money(r.p.cost)}</span>
                  ) : (
                    <span className="rounded-full bg-success/10 px-2 py-0.5 text-xs text-success">Al día</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Sheet open={!!editing} onOpenChange={(v) => !v && setEditing(null)}>
        <SheetContent side="right" className="w-full sm:max-w-xl flex flex-col gap-0 p-0">
          {editing && (
            <RecipeEditor
              product={editing}
              lines={recipes.filter((r) => r.product_id === editing.id)}
              ingredients={ingredients}
              byId={byId}
              tenantId={tenantId}
              reload={reload}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function RecipeEditor({
  product, lines, ingredients, byId, tenantId, reload,
}: {
  product: Product; lines: ProductRecipe[]; ingredients: Ingredient[];
  byId: Map<string, Ingredient & CostIngredient>; tenantId: string; reload: () => Promise<void>;
}) {
  const supabase = createClient();
  const [ingId, setIngId] = useState("");
  const [qty, setQty] = useState("");
  const cost = recipeCost(lines, byId);
  const fc = foodCost(cost, product.price);
  const sel = byId.get(ingId);

  async function addLine() {
    const q = parseFloat(qty);
    if (!ingId || !(q > 0)) return;
    const existing = lines.find((l) => l.ingredient_id === ingId);
    const { error } = existing
      ? await supabase.from("product_recipes").update({ quantity: q }).eq("id", existing.id)
      : await supabase.from("product_recipes").insert({ restaurant_id: tenantId, product_id: product.id, ingredient_id: ingId, quantity: q });
    if (error) { toast.error("No se pudo guardar la línea"); return; }
    setIngId(""); setQty("");
    reload();
  }

  async function removeLine(id: string) {
    await supabase.from("product_recipes").delete().eq("id", id);
    reload();
  }

  async function saveCost() {
    const { error } = await supabase.from("products").update({ cost }).eq("id", product.id).eq("restaurant_id", tenantId);
    if (error) { toast.error("No se pudo guardar el costo"); return; }
    toast.success(`Costo de ${product.name}: ${money(cost)}`);
    reload();
  }

  return (
    <>
      <SheetHeader className="border-b p-5">
        <SheetTitle className="font-display text-2xl font-medium">{product.name}</SheetTitle>
        <p className="text-sm text-muted-foreground">Receta por unidad vendida · precio {money(product.price)}</p>
      </SheetHeader>

      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {lines.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            Sin receta todavía. Agrega los insumos que lleva una unidad de este producto.
          </p>
        ) : (
          <div className="overflow-hidden rounded-xl border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-semibold">Insumo</th>
                  <th className="px-2 py-2 text-right font-semibold">Neto</th>
                  <th className="px-2 py-2 text-right font-semibold">Rend.</th>
                  <th className="px-2 py-2 text-right font-semibold">Bruto</th>
                  <th className="px-2 py-2 text-right font-semibold">Costo</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {lines.map((l) => {
                  const ing = byId.get(l.ingredient_id);
                  const y = yieldOf(ing);
                  return (
                    <tr key={l.id}>
                      <td className="px-3 py-2">
                        <span className="font-medium">{ing?.name ?? "?"}</span>
                        {ing?.is_prep && <span className="ml-1.5 rounded bg-info/10 px-1 text-[10px] text-info">prep.</span>}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{qtyFmt(l.quantity)} {ing?.unit}</td>
                      <td className={`px-2 py-2 text-right tabular-nums ${y < 100 ? "text-warning-foreground dark:text-warning" : "text-muted-foreground"}`}>{y}%</td>
                      <td className="px-2 py-2 text-right tabular-nums">{qtyFmt(grossQty(l.quantity, y))}</td>
                      <td className="px-2 py-2 text-right font-semibold tabular-nums">{money(lineCost(l, ing))}</td>
                      <td className="pr-2">
                        <button onClick={() => removeLine(l.id)} className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label="Quitar">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="rounded-xl border bg-muted/30 p-3 space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Agregar o cambiar insumo</p>
          <div className="flex gap-2">
            <select value={ingId} onChange={(e) => { setIngId(e.target.value); const ex = lines.find((l) => l.ingredient_id === e.target.value); setQty(ex ? String(ex.quantity) : ""); }}
              className="h-9 flex-1 rounded-lg border border-input bg-background px-2 text-sm">
              <option value="">Insumo…</option>
              {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit}){i.is_prep ? " · prep." : ""}</option>)}
            </select>
            <Input type="number" min="0" step="0.001" className="w-28" placeholder={sel ? `neto ${sel.unit}` : "Cant. neta"} value={qty} onChange={(e) => setQty(e.target.value)} />
            <Button size="sm" className="h-9" onClick={addLine}><Plus className="h-4 w-4" /></Button>
          </div>
          {sel && parseFloat(qty) > 0 && (
            <p className="text-[11px] text-muted-foreground">
              {qtyFmt(parseFloat(qty))} {sel.unit} netos con {yieldOf(sel)}% de rendimiento = <strong>{qtyFmt(grossQty(parseFloat(qty), yieldOf(sel)))} {sel.unit}</strong> a descontar · {money(lineCost({ ingredient_id: sel.id, quantity: parseFloat(qty) }, sel))}
            </p>
          )}
        </div>
      </div>

      <div className="border-t bg-card p-5 space-y-3">
        <div className="grid grid-cols-3 gap-3 text-center">
          <div><p className="text-xs text-muted-foreground">Costo</p><p className="font-display text-xl font-semibold">{money(cost)}</p></div>
          <div><p className="text-xs text-muted-foreground">% costo</p><p className={`font-display text-xl font-semibold ${fcTone(fc.foodCostPct)}`}>{fc.foodCostPct != null ? `${fc.foodCostPct.toFixed(1)}%` : "—"}</p></div>
          <div><p className="text-xs text-muted-foreground">Margen</p><p className="font-display text-xl font-semibold">{money(fc.margin)}</p></div>
        </div>
        <Button className="w-full" disabled={!lines.length || Math.abs(cost - (Number(product.cost) || 0)) < 0.01} onClick={saveCost}>
          {Math.abs(cost - (Number(product.cost) || 0)) < 0.01 ? "El costo del producto ya está al día" : `Guardar ${money(cost)} como costo del producto`}
        </Button>
      </div>
    </>
  );
}

// ─────────────────────────────────────────────────────────────
// Preparaciones (sub-recetas por lotes)
// ─────────────────────────────────────────────────────────────
function PrepsTab({
  ingredients, components, byId, tenantId, reload, missing,
}: {
  ingredients: Ingredient[]; components: PrepComponent[];
  byId: Map<string, Ingredient & CostIngredient>; tenantId: string; reload: () => Promise<void>; missing: boolean;
}) {
  const supabase = createClient();
  const preps = ingredients.filter((i) => i.is_prep);
  const [producing, setProducing] = useState<Ingredient | null>(null);
  const [batches, setBatches] = useState("1");
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [addFor, setAddFor] = useState<{ prep: string; comp: string; qty: string }>({ prep: "", comp: "", qty: "" });

  if (missing) {
    return (
      <Empty icon={AlertTriangle} title="Falta la tabla de preparaciones">
        En modo Supabase hay que ejecutar <code>supabase-production.sql</code> una vez.
      </Empty>
    );
  }
  if (!preps.length) {
    return (
      <Empty icon={CookingPot} title="Aún no hay preparaciones">
        En <strong>Inventario</strong>, edita un insumo (por ejemplo, &quot;Salsa BBQ&quot;), marca &quot;Es una preparación propia&quot; e indica cuánto rinde un lote.
      </Empty>
    );
  }

  const compsOf = (prepId: string) => components.filter((c) => c.prep_id === prepId).map((c) => ({ ...c, ingredient_id: c.component_id }));
  const plan = producing
    ? planProduction(parseFloat(batches) || 0, Number(producing.batch_yield) || 0, compsOf(producing.id), byId)
    : null;

  async function addComponent(prepId: string) {
    const q = parseFloat(addFor.qty);
    if (!addFor.comp || !(q > 0)) return;
    const existing = components.find((c) => c.prep_id === prepId && c.component_id === addFor.comp);
    const { error } = existing
      ? await supabase.from("prep_components").update({ quantity: q }).eq("id", existing.id)
      : await supabase.from("prep_components").insert({ restaurant_id: tenantId, prep_id: prepId, component_id: addFor.comp, quantity: q });
    if (error) { toast.error("No se pudo guardar el componente"); return; }
    setAddFor({ prep: "", comp: "", qty: "" });
    reload();
  }

  async function produce() {
    if (!producing || !plan || plan.produced <= 0) return;
    setBusy(true);
    const note = `[Producción] ${producing.name} × ${batches} lote${parseFloat(batches) === 1 ? "" : "s"}`;
    try {
      for (const c of plan.consume) {
        const ing = byId.get(c.ingredient_id);
        if (!ing || c.qty <= 0) continue;
        await supabase.from("stock_movements").insert({ restaurant_id: tenantId, ingredient_id: c.ingredient_id, type: "adjustment", quantity: -c.qty, notes: note, reference_id: null });
        await supabase.from("ingredients").update({ stock: Math.round((Number(ing.stock) - c.qty) * 1000) / 1000 }).eq("id", c.ingredient_id);
      }
      await supabase.from("stock_movements").insert({ restaurant_id: tenantId, ingredient_id: producing.id, type: "adjustment", quantity: plan.produced, notes: note, reference_id: null });
      await supabase.from("ingredients").update({
        stock: Math.round((Number(producing.stock) + plan.produced) * 1000) / 1000,
        cost_per_unit: weightedAverageCost(Number(producing.stock), Number(producing.cost_per_unit), plan.produced, plan.unitCost),
      }).eq("id", producing.id);
      toast.success(`Producidos ${qtyFmt(plan.produced)} ${producing.unit} de ${producing.name}`);
      setProducing(null); setBatches("1"); setForce(false);
      reload();
    } catch {
      toast.error("Error al registrar la producción");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {preps.map((prep) => {
        const comps = compsOf(prep.id);
        const batchCost = recipeCost(comps, byId);
        const unitCost = Number(prep.batch_yield) > 0 ? batchCost / Number(prep.batch_yield) : 0;
        const otherIngs = ingredients.filter((i) => i.id !== prep.id);
        return (
          <div key={prep.id} className="rounded-xl border bg-card">
            <div className="flex items-start gap-3 border-b p-4">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-info/10 text-info"><CookingPot className="h-[18px] w-[18px]" /></span>
              <div className="min-w-0 flex-1">
                <p className="font-display text-lg font-medium leading-tight">{prep.name}</p>
                <p className="text-xs text-muted-foreground">
                  Rinde {prep.batch_yield ? `${qtyFmt(Number(prep.batch_yield))} ${prep.unit}` : "— (configúralo en Inventario)"} por lote · stock {qtyFmt(prep.stock)} {prep.unit}
                </p>
              </div>
              <Button size="sm" disabled={!comps.length || !prep.batch_yield} onClick={() => { setProducing(prep); setBatches("1"); setForce(false); }}>
                <Factory className="mr-1.5 h-3.5 w-3.5" /> Producir
              </Button>
            </div>
            <div className="p-4 space-y-2">
              {comps.length === 0 && <p className="text-sm text-muted-foreground">Sin componentes. Agrega lo que lleva un lote.</p>}
              {comps.map((c) => {
                const ing = byId.get(c.component_id);
                return (
                  <div key={c.id} className="flex items-center gap-2 text-sm">
                    <span className="flex-1 truncate">{ing?.name ?? "?"}</span>
                    <span className="tabular-nums text-muted-foreground">{qtyFmt(c.quantity)} {ing?.unit}</span>
                    <span className="w-16 text-right tabular-nums">{money(lineCost(c, ing))}</span>
                    <button onClick={async () => { await supabase.from("prep_components").delete().eq("id", c.id); reload(); }}
                      className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:text-destructive" aria-label="Quitar">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
              <div className="flex gap-2 pt-1">
                <select value={addFor.prep === prep.id ? addFor.comp : ""} onChange={(e) => setAddFor({ prep: prep.id, comp: e.target.value, qty: addFor.prep === prep.id ? addFor.qty : "" })}
                  className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-xs">
                  <option value="">Componente…</option>
                  {otherIngs.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
                </select>
                <Input type="number" min="0" step="0.001" placeholder="Neto/lote" className="h-8 w-24 text-xs"
                  value={addFor.prep === prep.id ? addFor.qty : ""} onChange={(e) => setAddFor({ prep: prep.id, comp: addFor.prep === prep.id ? addFor.comp : "", qty: e.target.value })} />
                <Button size="sm" variant="outline" className="h-8" onClick={() => addComponent(prep.id)}><Plus className="h-3.5 w-3.5" /></Button>
              </div>
            </div>
            <div className="flex justify-between border-t bg-muted/30 px-4 py-2.5 text-sm">
              <span className="text-muted-foreground">Costo por lote <strong className="text-foreground">{money(batchCost)}</strong></span>
              <span className="text-muted-foreground">por {prep.unit}: <strong className="text-foreground">${unitCost.toFixed(4)}</strong></span>
            </div>
          </div>
        );
      })}

      <Dialog open={!!producing} onOpenChange={(v) => !v && setProducing(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>Producir {producing?.name}</DialogTitle></DialogHeader>
          {producing && plan && (
            <div className="space-y-4">
              <div className="flex items-end gap-3">
                <div className="flex-1">
                  <label className="text-sm font-medium">Lotes</label>
                  <Input type="number" min="0.1" step="0.5" value={batches} onChange={(e) => setBatches(e.target.value)} />
                </div>
                <div className="rounded-lg bg-success/10 px-3 py-2 text-right text-success">
                  <p className="text-[11px]">Se obtienen</p>
                  <p className="font-semibold tabular-nums">{qtyFmt(plan.produced)} {producing.unit}</p>
                </div>
              </div>
              <div className="overflow-hidden rounded-lg border text-sm">
                {plan.consume.map((c) => {
                  const ing = byId.get(c.ingredient_id);
                  return (
                    <div key={c.ingredient_id} className={`flex items-center gap-2 border-b px-3 py-2 last:border-0 ${c.short > 0 ? "bg-destructive/5" : ""}`}>
                      <span className="flex-1">{c.name}</span>
                      <span className="tabular-nums">−{qtyFmt(c.qty)} {ing?.unit}</span>
                      <span className={`w-28 text-right text-xs tabular-nums ${c.short > 0 ? "text-destructive font-semibold" : "text-muted-foreground"}`}>
                        {c.short > 0 ? `faltan ${qtyFmt(c.short)}` : `hay ${qtyFmt(c.available)}`}
                      </span>
                    </div>
                  );
                })}
              </div>
              <p className="text-sm text-muted-foreground">
                Costo de la producción <strong className="text-foreground">{money(plan.totalCost)}</strong> · ${plan.unitCost.toFixed(4)} por {producing.unit}
              </p>
              {!plan.feasible && (
                <label className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                  <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} className="mt-0.5 h-4 w-4" />
                  <span>El stock registrado no alcanza. Producir igualmente (quedará stock negativo para corregir en el conteo físico).</span>
                </label>
              )}
              <Button className="w-full" disabled={busy || plan.produced <= 0 || (!plan.feasible && !force)} onClick={produce}>
                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Registrar producción
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Conteo físico (teórico vs real)
// ─────────────────────────────────────────────────────────────
function CountTab({ ingredients, tenantId, reload }: { ingredients: Ingredient[]; tenantId: string; reload: () => Promise<void> }) {
  const supabase = createClient();
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);

  const counted = ingredients
    .filter((i) => counts[i.id] !== undefined && counts[i.id] !== "")
    .map((i) => ({ ing: i, real: parseFloat(counts[i.id]), ...countVariance(i.stock, parseFloat(counts[i.id]), i.cost_per_unit) }))
    .filter((r) => Number.isFinite(r.real));
  const changed = counted.filter((r) => Math.abs(r.diff) > 0.0005);
  const lossValue = changed.filter((r) => r.value < 0).reduce((s, r) => s + r.value, 0);
  const gainValue = changed.filter((r) => r.value > 0).reduce((s, r) => s + r.value, 0);
  const shown = ingredients.filter((i) => !search || i.name.toLowerCase().includes(search.toLowerCase()));

  async function save() {
    setSaving(true);
    const date = new Date().toLocaleDateString("es");
    for (const r of changed) {
      await supabase.from("stock_movements").insert({
        restaurant_id: tenantId, ingredient_id: r.ing.id, type: "adjustment", quantity: r.diff,
        notes: `[Conteo físico ${date}] teórico ${qtyFmt(r.ing.stock)} → real ${qtyFmt(r.real)}`, reference_id: null,
      });
      await supabase.from("ingredients").update({ stock: r.real }).eq("id", r.ing.id).eq("restaurant_id", tenantId);
    }
    setSaving(false); setConfirm(false); setCounts({});
    toast.success(`Conteo aplicado: ${changed.length} insumo${changed.length === 1 ? "" : "s"} ajustado${changed.length === 1 ? "" : "s"}`);
    reload();
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Contados" value={`${counted.length} / ${ingredients.length}`} hint="Deja vacío lo que no contaste" />
        <Kpi label="Con diferencia" value={String(changed.length)} tone={changed.length ? "text-warning" : "text-success"} />
        <Kpi label="Faltante" value={money(lossValue)} tone={lossValue < 0 ? "text-destructive" : "text-muted-foreground"} hint="Valor de lo que falta" />
        <Kpi label="Sobrante" value={money(gainValue)} tone={gainValue > 0 ? "text-info" : "text-muted-foreground"} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Buscar insumo…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Button variant="outline" disabled={!counted.length} onClick={() => setCounts({})}>Limpiar</Button>
        <Button disabled={!changed.length} onClick={() => setConfirm(true)}>
          <CheckCircle2 className="mr-2 h-4 w-4" /> Aplicar conteo ({changed.length})
        </Button>
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 font-semibold">Insumo</th>
              <th className="px-3 py-2.5 text-right font-semibold">Teórico</th>
              <th className="px-3 py-2.5 font-semibold">Real contado</th>
              <th className="px-3 py-2.5 text-right font-semibold">Diferencia</th>
              <th className="px-4 py-2.5 text-right font-semibold">Valor</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {shown.map((i) => {
              const v = counts[i.id];
              const has = v !== undefined && v !== "" && Number.isFinite(parseFloat(v));
              const res = has ? countVariance(i.stock, parseFloat(v), i.cost_per_unit) : null;
              return (
                <tr key={i.id}>
                  <td className="px-4 py-2">
                    <span className="font-medium">{i.name}</span>
                    {i.purchase_unit && Number(i.purchase_factor) > 1 && (
                      <span className="ml-1.5 text-[11px] text-muted-foreground">1 {i.purchase_unit} = {qtyFmt(Number(i.purchase_factor))} {i.unit}</span>
                    )}
                  </td>
                  <td className={`px-3 py-2 text-right tabular-nums ${i.stock < 0 ? "text-destructive font-semibold" : ""}`}>{qtyFmt(i.stock)} {i.unit}</td>
                  <td className="px-3 py-1.5">
                    <Input type="number" step="0.001" className="h-8 w-32" placeholder={i.unit}
                      value={v ?? ""} onChange={(e) => setCounts((c) => ({ ...c, [i.id]: e.target.value }))} />
                  </td>
                  <td className={`px-3 py-2 text-right tabular-nums ${res ? (res.diff < 0 ? "text-destructive" : res.diff > 0 ? "text-info" : "text-success") : "text-muted-foreground"}`}>
                    {res ? `${res.diff > 0 ? "+" : ""}${qtyFmt(res.diff)} ${i.unit}` : "—"}
                  </td>
                  <td className={`px-4 py-2 text-right font-semibold tabular-nums ${res ? (res.value < 0 ? "text-destructive" : res.value > 0 ? "text-info" : "text-success") : "text-muted-foreground"}`}>
                    {res ? money(res.value) : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={confirm}
        title="Aplicar conteo físico"
        description={`Se ajustará el stock de ${changed.length} insumo(s) al valor contado. Faltante ${money(lossValue)} · sobrante ${money(gainValue)}. Cada ajuste queda registrado en Movimientos.`}
        confirmLabel={saving ? "Aplicando…" : "Aplicar"}
        onConfirm={save}
        onCancel={() => setConfirm(false)}
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 font-display text-2xl font-semibold tabular-nums ${tone ?? ""}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Empty({ icon: Icon, title, children }: { icon: typeof Factory; title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-md rounded-xl border border-dashed p-10 text-center">
      <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><Icon className="h-5 w-5" /></span>
      <p className="font-medium">{title}</p>
      <p className="mt-1 text-sm text-muted-foreground">{children}</p>
    </div>
  );
}
