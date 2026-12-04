"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { createClient } from "@/lib/supabase/client";
import { Settings } from "@/lib/types";
import { Loader2, Save, Upload, Store, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { toast } from "sonner";
import { useTenantId } from "@/lib/tenant-client";
import { clearSettingsCache } from "@/lib/settings";

export default function SettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadingFav, setUploadingFav] = useState(false);

  const supabase = createClient();
  const { tenantId } = useTenantId();

  async function load() {
    if (!tenantId) return;
    const { data, error } = await supabase
      .from("settings")
      .select("*")
      .eq("restaurant_id", tenantId)
      .maybeSingle();
    if (error?.code === "42P01") { setNeedsSetup(true); setLoading(false); return; }
    setSettings(
      data ?? {
        id: 1, restaurant_name: "Mi Restaurante", logo_url: null, favicon_url: null,
        address: null, phone: null, rfc: null, tax_enabled: false, tax_rate: 18, tax_label: "ITBIS",
        tax_inclusive: true, auto_print_kitchen: false, enable_online_payment: false,
        enable_qr_tip: false, enable_qr_ordering: true, loyalty_enabled: false, loyalty_points_per_currency: 1,
        manager_pin: null,
        rnc: null, razon_social: null, ncf_default_type: "B02",
        updated_at: new Date().toISOString(),
      }
    );
    setLoading(false);
  }

  const [pinConfigured, setPinConfigured] = useState(false);
  const [newPin, setNewPin] = useState("");
  const [savingPin, setSavingPin] = useState(false);

  async function loadPinStatus() {
    if (!tenantId) return;
    const { data } = await supabase.rpc("manager_pin_status", { p_restaurant_id: tenantId });
    setPinConfigured(data === true);
  }

  async function saveManagerPin(pin: string | null) {
    if (!tenantId) return;
    setSavingPin(true);
    const { error } = await supabase.rpc("set_manager_pin", { p_restaurant_id: tenantId, p_pin: pin });
    setSavingPin(false);
    if (error) { toast.error(error.message || "No se pudo guardar el PIN"); return; }
    setNewPin("");
    setPinConfigured(pin !== null);
    toast.success(pin ? "PIN del gerente guardado" : "PIN del gerente quitado");
  }

  useEffect(() => {
    if (tenantId) loadPinStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  useEffect(() => {
    if (tenantId) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  function set<K extends keyof Settings>(key: K, value: Settings[K]) {
    setSettings((s) => (s ? { ...s, [key]: value } : s));
  }

  async function uploadLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    const fileName = `logo-${Date.now()}-${file.name}`;
    const { error } = await supabase.storage.from("branding").upload(fileName, file, { upsert: true });
    if (error) { toast.error("Error al subir el logo"); setUploading(false); return; }
    const { data } = supabase.storage.from("branding").getPublicUrl(fileName);
    set("logo_url", data.publicUrl);
    setUploading(false);
    toast.success("Logo subido — recuerda guardar");
  }

  async function uploadFavicon(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFav(true);
    const fileName = `favicon-${Date.now()}-${file.name}`;
    const { error } = await supabase.storage.from("branding").upload(fileName, file, { upsert: true });
    if (error) { toast.error("Error al subir el favicon"); setUploadingFav(false); return; }
    const { data } = supabase.storage.from("branding").getPublicUrl(fileName);
    set("favicon_url", data.publicUrl);
    setUploadingFav(false);
    toast.success("Favicon subido — recuerda guardar");
  }

  async function save() {
    if (!settings || !tenantId) return;
    setSaving(true);
    // Upsert por restaurant_id (no por id=1 que es legacy).
    // Si el row no existe (tenant nuevo), lo crea.
    const { error } = await supabase.from("settings").upsert({
      restaurant_id: tenantId,
      restaurant_name: settings.restaurant_name,
      logo_url: settings.logo_url,
      favicon_url: settings.favicon_url,
      address: settings.address,
      phone: settings.phone,
      rfc: settings.rfc,
      tax_enabled: settings.tax_enabled,
      tax_rate: settings.tax_rate,
      tax_label: settings.tax_label,
      tax_inclusive: settings.tax_inclusive,
      auto_print_kitchen: settings.auto_print_kitchen,
      enable_online_payment: settings.enable_online_payment,
      enable_qr_tip: settings.enable_qr_tip,
      enable_qr_ordering: settings.enable_qr_ordering,
      qr_require_table: !!settings.qr_require_table,
      loyalty_enabled: settings.loyalty_enabled,
      loyalty_points_per_currency: settings.loyalty_points_per_currency,
      rnc: settings.rnc,
      razon_social: settings.razon_social,
      ncf_default_type: settings.ncf_default_type,
      updated_at: new Date().toISOString(),
    }, { onConflict: "restaurant_id" });
    setSaving(false);
    if (error) { toast.error("Error al guardar"); return; }
    clearSettingsCache(); // invalidar cache de useTenantId/getSettings
    toast.success("Ajustes guardados");
  }

  if (loading) return (
    <div className="min-h-screen flex items-center justify-center">
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
    </div>
  );

  if (needsSetup) return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 bg-background">
      <Store className="h-12 w-12 text-primary" />
      <h2 className="text-xl font-bold">Configura la tabla de ajustes</h2>
      <p className="text-muted-foreground text-center max-w-md">
        Ejecuta <code className="bg-muted px-1 rounded">supabase-settings.sql</code> en
        Supabase (SQL Editor), luego reintenta.
      </p>
      <Button onClick={() => { setNeedsSetup(false); setLoading(true); load(); }}>Reintentar</Button>
    </div>
  );

  if (!settings) return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4">
      <AlertCircle className="h-10 w-10 text-destructive" />
      <p className="font-semibold">No se pudieron cargar los ajustes</p>
    </div>
  );

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-14 lg:top-0 z-20 flex flex-wrap items-center gap-3 border-b bg-background/85 px-6 py-4 backdrop-blur supports-[backdrop-filter]:bg-background/70">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><Store className="h-[18px] w-[18px]" /></span>
        <h1 className="font-display text-2xl font-medium tracking-tight">Ajustes del Restaurante</h1>
        <div className="flex-1" />
      </header>

      <div className="max-w-2xl mx-auto p-6 space-y-6">
        <Card>
          <CardHeader><CardTitle className="text-base">Marca</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label>Logo</Label>
              <div className="flex items-center gap-4 mt-1">
                <div className="relative h-20 w-20 rounded-xl bg-muted overflow-hidden border shrink-0">
                  {settings.logo_url ? (
                    <Image src={settings.logo_url} alt="Logo" fill className="object-cover" />
                  ) : (
                    <div className="flex items-center justify-center h-full text-3xl">🍽️</div>
                  )}
                </div>
                <div>
                  <Input type="file" accept="image/*" onChange={uploadLogo} disabled={uploading} />
                  {uploading && <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" /> Subiendo...</p>}
                  <p className="text-xs text-muted-foreground mt-1">PNG o JPG, cuadrado de preferencia</p>
                </div>
              </div>
            </div>
            <div>
              <Label>Favicon (ícono de la pestaña)</Label>
              <div className="flex items-center gap-4 mt-1">
                <div className="relative h-12 w-12 rounded-lg bg-muted overflow-hidden border shrink-0">
                  {settings.favicon_url ? (
                    <Image src={settings.favicon_url} alt="Favicon" fill className="object-contain p-1" />
                  ) : (
                    <div className="flex items-center justify-center h-full text-xl">🍽️</div>
                  )}
                </div>
                <div>
                  <Input type="file" accept="image/png,image/x-icon,image/svg+xml,image/jpeg" onChange={uploadFavicon} disabled={uploadingFav} />
                  {uploadingFav && <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" /> Subiendo...</p>}
                  <p className="text-xs text-muted-foreground mt-1">PNG o ICO, 32×32 o 64×64 px</p>
                </div>
              </div>
            </div>
            <div>
              <Label>Nombre del restaurante</Label>
              <Input value={settings.restaurant_name}
                onChange={(e) => set("restaurant_name", e.target.value)} className="mt-1" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Datos para el ticket</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label>Dirección</Label>
              <Input value={settings.address ?? ""} onChange={(e) => set("address", e.target.value)} className="mt-1" placeholder="Av. Principal 123" />
            </div>
            <div>
              <Label>Teléfono</Label>
              <Input value={settings.phone ?? ""} onChange={(e) => set("phone", e.target.value)} className="mt-1" placeholder="+1 809 555 1234" />
            </div>
            <Separator />
            <div className="flex items-center gap-3">
              <input type="checkbox" id="tax" checked={settings.tax_enabled}
                onChange={(e) => set("tax_enabled", e.target.checked)} className="rounded" />
              <Label htmlFor="tax">Desglosar impuesto en la factura</Label>
            </div>
            {settings.tax_enabled && (
              <div className="space-y-4 pl-6">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Nombre del impuesto</Label>
                    <Input value={settings.tax_label}
                      onChange={(e) => set("tax_label", e.target.value)} className="mt-1" placeholder="ITBIS" />
                  </div>
                  <div>
                    <Label>Porcentaje (%)</Label>
                    <Input type="number" min="0" max="100" step="0.01" value={settings.tax_rate}
                      onChange={(e) => set("tax_rate", parseFloat(e.target.value) || 0)} className="mt-1" />
                  </div>
                </div>
                <div>
                  <Label>Modo de cálculo</Label>
                  <div className="flex gap-2 mt-1">
                    <Button type="button" variant={settings.tax_inclusive ? "default" : "outline"} size="sm"
                      className={settings.tax_inclusive ? "bg-primary hover:bg-primary/90" : ""}
                      onClick={() => set("tax_inclusive", true)}>
                      Incluido en el precio
                    </Button>
                    <Button type="button" variant={!settings.tax_inclusive ? "default" : "outline"} size="sm"
                      className={!settings.tax_inclusive ? "bg-primary hover:bg-primary/90" : ""}
                      onClick={() => set("tax_inclusive", false)}>
                      Sumado por encima
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    {settings.tax_inclusive
                      ? "El precio del menú ya incluye el impuesto (se desglosa en la factura)."
                      : "El impuesto se suma al precio del menú (precio + impuesto = total)."}
                  </p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* ── Datos fiscales NCF — DGII República Dominicana ── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              🇩🇴 Datos Fiscales — NCF (DGII)
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Información requerida para emitir comprobantes fiscales en República Dominicana.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>RNC del Restaurante</Label>
                <Input
                  value={settings.rnc ?? ""}
                  onChange={(e) => set("rnc", e.target.value.replace(/\D/g, "") || null)}
                  className="mt-1 tabular"
                  maxLength={11}
                  placeholder="130123456"
                />
              </div>
              <div>
                <Label>Razón Social</Label>
                <Input
                  value={settings.razon_social ?? ""}
                  onChange={(e) => set("razon_social", e.target.value || null)}
                  className="mt-1"
                  placeholder="El Buen Comer SRL"
                />
              </div>
            </div>
            <div>
              <Label>Tipo NCF por defecto</Label>
              <select
                value={settings.ncf_default_type}
                onChange={(e) => set("ncf_default_type", e.target.value as Settings["ncf_default_type"])}
                className="mt-1 w-full h-9 rounded-lg border border-input bg-transparent px-3 text-sm"
              >
                <option value="B02">B02 — Consumidor Final (default)</option>
                <option value="B01">B01 — Crédito Fiscal</option>
                <option value="B14">B14 — Régimen Especial</option>
                <option value="B15">B15 — Gubernamental</option>
              </select>
              <p className="text-xs text-muted-foreground mt-1">
                Se usa al cobrar si el cajero no elige otro. <strong>B02</strong> es lo más común para venta al público.
              </p>
            </div>
            <div className="pt-2">
              <a href="/admin/ncf" className="text-sm text-primary hover:underline font-medium">
                → Administrar secuencias de NCF
              </a>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Operación</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <Toggle
              label="Auto-impresión en cocina"
              desc="Imprime la comanda automáticamente al entrar un pedido nuevo (impresora térmica USB)."
              checked={settings.auto_print_kitchen}
              onChange={(v) => set("auto_print_kitchen", v)}
            />
            <Separator />
            <Toggle
              label="Pedidos desde el QR"
              desc="Permite a los clientes ordenar desde el menú QR. Si lo apagas, el QR solo muestra la carta."
              checked={settings.enable_qr_ordering}
              onChange={(v) => set("enable_qr_ordering", v)}
            />
            <Toggle
              label="Exigir el QR de la mesa"
              desc="Solo se puede pedir y llamar al mesero escaneando el QR propio de cada mesa (Panel → Mesas). Evita pedidos falsos a otras mesas o desde fuera del local."
              checked={!!settings.qr_require_table}
              onChange={(v) => set("qr_require_table", v)}
            />
            <Toggle
              label="Propina en el QR"
              desc="Muestra opciones de propina al cliente al hacer su pedido."
              checked={settings.enable_qr_tip}
              onChange={(v) => set("enable_qr_tip", v)}
            />
            <Toggle
              label="Pago en línea desde el QR"
              desc="Permite pagar con MercadoPago al ordenar desde el QR. Requiere configurar el token."
              checked={settings.enable_online_payment}
              onChange={(v) => set("enable_online_payment", v)}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Programa de Lealtad</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <Toggle
              label="Activar puntos de lealtad"
              desc="Los clientes acumulan puntos por cada compra."
              checked={settings.loyalty_enabled}
              onChange={(v) => set("loyalty_enabled", v)}
            />
            {settings.loyalty_enabled && (
              <div className="pl-6">
                <Label>Puntos por cada $1 gastado</Label>
                <Input type="number" min="0" step="0.1" value={settings.loyalty_points_per_currency}
                  onChange={(e) => set("loyalty_points_per_currency", parseFloat(e.target.value) || 0)}
                  className="mt-1 w-32" />
                <p className="text-xs text-muted-foreground mt-1">
                  Ej: 1 punto por $1 → una compra de $100 da 100 puntos.
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Seguridad — PIN del Gerente</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              El PIN se pedirá para acciones sensibles: cancelar órdenes, reembolsos y marcar productos como agotados.
              Se guarda cifrado y nadie puede verlo; si se olvida, se asigna uno nuevo.
            </p>
            <p className="text-sm">
              Estado:{" "}
              {pinConfigured
                ? <span className="font-medium text-success">PIN configurado</span>
                : <span className="font-medium text-warning-foreground dark:text-warning">sin PIN (las acciones se permiten sin pedirlo)</span>}
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <Label>{pinConfigured ? "Nuevo PIN" : "PIN"} (4 a 6 dígitos)</Label>
                <Input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="••••"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))}
                  className="mt-1 w-32 text-center text-lg tracking-[0.4em] font-bold"
                />
              </div>
              <Button variant="outline" onClick={() => saveManagerPin(newPin)} disabled={savingPin || !/^\d{4,6}$/.test(newPin)}>
                {pinConfigured ? "Cambiar PIN" : "Guardar PIN"}
              </Button>
              {pinConfigured && (
                <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => saveManagerPin(null)} disabled={savingPin}>
                  Quitar PIN
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        <Button className="w-full bg-primary hover:bg-primary/90 text-white" size="lg" onClick={save} disabled={saving}>
          {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
          Guardar Ajustes
        </Button>
      </div>
    </div>
  );
}

function Toggle({
  label, desc, checked, onChange,
}: {
  label: string; desc: string; checked: boolean; onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <p className="font-medium text-sm">{label}</p>
        <p className="text-xs text-muted-foreground">{desc}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${checked ? "bg-primary" : "bg-muted"}`}
      >
        <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${checked ? "translate-x-6" : "translate-x-1"}`} />
      </button>
    </div>
  );
}
