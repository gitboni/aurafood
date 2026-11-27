"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Profile, UserRole } from "@/lib/types";
import {
  UserPlus, Shield, Users, Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { toast } from "sonner";
import { KeyRound } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useTenantId } from "@/lib/tenant-client";
import { createStaffUser } from "./actions";

const ROLE_LABELS: Record<UserRole, string> = { admin: "Administrador", cashier: "Cajero", kitchen: "Cocina" };
const ROLE_COLORS: Record<UserRole, string> = { admin: "bg-info/10 text-info", cashier: "bg-warning/10 text-warning", kitchen: "bg-success/10 text-success" };

export default function UsersPage() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("cashier");
  const [creating, setCreating] = useState(false);
  // Códigos de cajero
  const [withPin, setWithPin] = useState<Set<string>>(new Set());
  const [pinTarget, setPinTarget] = useState<Profile | null>(null);
  const [pinValue, setPinValue] = useState("");
  const [savingPin, setSavingPin] = useState(false);

  const supabase = createClient();
  const { tenantId } = useTenantId();

  async function loadProfiles() {
    if (!tenantId) return;
    // Solo los usuarios de ESTE restaurante (excluye super_admin global
    // que tiene restaurant_id pero rol distinto, y otros tenants).
    const { data } = await supabase
      .from("profiles")
      .select("*")
      .eq("restaurant_id", tenantId)
      .in("role", ["admin", "cashier", "kitchen"])
      .order("created_at");
    if (data) setProfiles(data);
    const { data: ids } = await supabase.rpc("staff_pin_status", { p_restaurant_id: tenantId });
    setWithPin(new Set(((ids ?? []) as unknown[]).map(String)));
  }

  function randomPin() {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return String(1000 + (a[0] % 9000));
  }

  async function savePin(clear = false) {
    if (!pinTarget) return;
    if (!clear && !/^\d{4,6}$/.test(pinValue)) { toast.error("El código debe tener de 4 a 6 dígitos"); return; }
    setSavingPin(true);
    const { error } = await supabase.rpc("set_staff_pin", { p_user_id: pinTarget.id, p_pin: clear ? null : pinValue });
    setSavingPin(false);
    if (error) { toast.error(error.message); return; }
    toast.success(clear ? "Código eliminado" : `Código asignado a ${pinTarget.display_name}`);
    setPinTarget(null);
    setPinValue("");
    loadProfiles();
  }

  useEffect(() => {
    if (tenantId) loadProfiles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  async function createUser() {
    if (!email || !password || !name) { toast.error("Completa todos los campos"); return; }
    if (!tenantId) { toast.error("No se pudo identificar el restaurante"); return; }
    setCreating(true);

    // Server action con service role → NO reemplaza tu sesión de admin
    // (antes el signUp del cliente te deslogueaba al crear un usuario).
    const res = await createStaffUser(email, password, name, role);
    setCreating(false);

    if (!res.ok) { toast.error(res.error); return; }

    toast.success(`Usuario ${name} creado como ${ROLE_LABELS[role]}`);
    setName(""); setEmail(""); setPassword(""); setRole("cashier");
    loadProfiles();
  }

  async function updateRole(profileId: string, newRole: string) {
    if (!tenantId) return;
    await supabase
      .from("profiles")
      .update({ role: newRole })
      .eq("id", profileId)
      .eq("restaurant_id", tenantId);
    toast.success("Rol actualizado");
    loadProfiles();
  }

  async function deleteUser(profileId: string) {
    if (!confirm("¿Eliminar este usuario?")) return;
    if (!tenantId) return;
    await supabase
      .from("profiles")
      .delete()
      .eq("id", profileId)
      .eq("restaurant_id", tenantId);
    toast.success("Usuario eliminado");
    loadProfiles();
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-14 lg:top-0 z-20 flex flex-wrap items-center gap-3 border-b bg-background/85 px-6 py-4 backdrop-blur supports-[backdrop-filter]:bg-background/70">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><Users className="h-[18px] w-[18px]" /></span>
        <h1 className="font-display text-2xl font-medium tracking-tight">Gestión de Usuarios</h1>
        <div className="flex-1" />
      </header>

      <div className="max-w-3xl mx-auto p-6 space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><UserPlus className="h-5 w-5" /> Crear Usuario</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div><Label>Nombre</Label><Input placeholder="Juan Pérez" value={name} onChange={(e) => setName(e.target.value)} /></div>
              <div><Label>Email</Label><Input type="email" placeholder="juan@email.com" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div><Label>Contraseña</Label><Input type="password" placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
              <div>
                <Label>Rol</Label>
                <Select value={role} onValueChange={(v) => v && setRole(v as UserRole)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="admin">Administrador</SelectItem>
                    <SelectItem value="cashier">Cajero</SelectItem>
                    <SelectItem value="kitchen">Cocina</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <Button className="w-full bg-primary hover:bg-primary/90" onClick={createUser} disabled={creating}>
              {creating ? "Creando..." : "Crear Usuario"}
            </Button>
          </CardContent>
        </Card>

        <Separator />

        <div>
          <h2 className="text-lg font-bold mb-4 flex items-center gap-2">
            <Shield className="h-5 w-5" /> Usuarios Registrados ({profiles.length})
          </h2>
          <div className="grid gap-3">
            {profiles.map((p) => (
              <Card key={p.id}>
                <CardContent className="flex items-center gap-4 p-4">
                  <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center text-primary font-bold">
                    {(p.display_name || "U")[0].toUpperCase()}
                  </div>
                  <div className="flex-1">
                    <p className="font-medium">{p.display_name || "Sin nombre"}</p>
                    <p className="text-xs text-muted-foreground">{new Date(p.created_at).toLocaleDateString("es")}</p>
                  </div>
                  <Badge className={ROLE_COLORS[p.role]}>{ROLE_LABELS[p.role]}</Badge>
                  <Button variant="outline" size="sm" className="gap-1.5" onClick={() => { setPinTarget(p); setPinValue(""); }}
                    title="Código para identificarse en la caja del POS">
                    <KeyRound className="h-3.5 w-3.5" />
                    {withPin.has(p.id) ? "Cambiar código" : "Asignar código"}
                  </Button>
                  <Select value={p.role} onValueChange={(v) => v && updateRole(p.id, v)}>
                    <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="admin">Administrador</SelectItem>
                      <SelectItem value="cashier">Cajero</SelectItem>
                      <SelectItem value="kitchen">Cocina</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button variant="ghost" size="icon" className="text-destructive" onClick={() => deleteUser(p.id)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>

        <Dialog open={!!pinTarget} onOpenChange={(v) => !v && setPinTarget(null)}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader><DialogTitle>Código de caja · {pinTarget?.display_name}</DialogTitle></DialogHeader>
            <p className="text-sm text-muted-foreground">
              Con este código la persona se identifica en el POS: abre su turno, cobra y hace su corte. Debe ser único en el restaurante.
            </p>
            <div className="flex gap-2">
              <Input inputMode="numeric" maxLength={6} placeholder="4 a 6 dígitos" className="h-11 text-center font-mono text-xl tracking-[0.4em]"
                value={pinValue} onChange={(e) => setPinValue(e.target.value.replace(/\D/g, "").slice(0, 6))} />
              <Button variant="outline" className="h-11" onClick={() => setPinValue(randomPin())}>Generar</Button>
            </div>
            <p className="text-xs text-muted-foreground">Anótalo y entrégaselo: por seguridad no se puede volver a ver, solo cambiar.</p>
            <div className="flex gap-2">
              {pinTarget && withPin.has(pinTarget.id) && (
                <Button variant="ghost" className="text-destructive" disabled={savingPin} onClick={() => savePin(true)}>Quitar código</Button>
              )}
              <Button className="flex-1" disabled={savingPin || pinValue.length < 4} onClick={() => savePin(false)}>Guardar código</Button>
            </div>
          </DialogContent>
        </Dialog>

        <Card className="bg-info/10 border-info/30">
          <CardContent className="p-4 text-sm text-info">
            <p className="font-bold mb-1">Permisos por rol:</p>
            <ul className="space-y-1">
              <li><strong>Administrador:</strong> Acceso completo — POS, Cocina, Admin, Reportes, Usuarios</li>
              <li><strong>Cajero:</strong> POS y Cocina — puede tomar pedidos y ver estado</li>
              <li><strong>Cocina:</strong> Solo pantalla de cocina — ver y actualizar pedidos</li>
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
