# AuraFood

POS, menú QR, cocina, inventario y facturación NCF (DGII) para restaurantes. Es multi-restaurante (SaaS): cada restaurante vive en `/r/<slug>/...`.

Stack: Next.js 16 (App Router) · React 19 · Tailwind 4 · base de datos **SQLite local** o **Supabase**.

## Arranque rápido (base de datos local)

Requisito: **Node 22.13 o superior** (trae `node:sqlite`, no hay que compilar nada).

```powershell
npm install
npm run dev
```

Abre http://localhost:3000. En el primer arranque se crea `data/aurafood.db` con:

- el restaurante **El Buen Comer** (`/r/el-buen-comer`), con menú, mesas, inventario y una secuencia NCF B02 de prueba;
- 4 usuarios (super admin, admin, caja y cocina) con **contraseñas aleatorias**, guardadas en `data/CREDENCIALES.txt`.

Entra en `/login` con uno de esos usuarios. Después cambia las contraseñas y borra `CREDENCIALES.txt`.

Para fijar tu propio super admin antes del primer arranque, crea `.env.local`:

```
LOCAL_ADMIN_EMAIL=tu@correo.com
LOCAL_ADMIN_PASSWORD=una-contraseña-larga
LOCAL_SEED_DEMO=false   # sin menú ni usuarios de demo
```

### Usarlo en el restaurante (varios equipos)

Arranca en el equipo que hará de servidor:

```powershell
npm run build
npm run start -- -H 0.0.0.0
```

Las tablets de cocina, caja o el menú QR entran por la IP de ese equipo, por ejemplo `http://192.168.1.50:3000`. No hace falta internet salvo para MercadoPago y el email de bienvenida.

### Copias de seguridad

Todo está en la carpeta `data/`: la base `aurafood.db` y las imágenes subidas en `storage/`. Para respaldar, **detén la app** y copia la carpeta `data/` completa.

### Empezar de cero

```powershell
npm run db:reset -- --yes
```

Borra la base (no las imágenes). En el siguiente arranque se crea una nueva, con usuarios nuevos.

## Elegir la base de datos

| Variable | Valor | Efecto |
|---|---|---|
| `NEXT_PUBLIC_DB_PROVIDER` | `sqlite` | Base local en `data/aurafood.db` (por defecto si no hay Supabase configurado) |
| `NEXT_PUBLIC_DB_PROVIDER` | `supabase` | Usa Supabase (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) |

El modo SQLite **no sirve en Vercel** (disco de solo lectura y varias instancias). Para la nube, usa Supabase.

## Cómo funciona el modo local

El código de la app no cambia: sigue llamando a `supabase.from(...)`, `supabase.auth...`, `supabase.channel(...)` y `supabase.storage...`. En modo SQLite, `src/lib/supabase/*` devuelve un cliente compatible:

| Pieza | Supabase | Modo local |
|---|---|---|
| Consultas | PostgREST | `src/lib/localdb/engine.ts`: SQL parametrizado validado contra el esquema; soporta `*, order_items(*)`, alias y relaciones anidadas |
| Permisos | Políticas RLS | `src/lib/localdb/policies.ts`: aislamiento por restaurante y roles |
| Login | Supabase Auth | Usuarios con contraseña scrypt y sesión en cookie httpOnly (`src/lib/localdb/auth.ts`) |
| Tiempo real | Realtime | Server-Sent Events (`/api/local/realtime`) |
| Imágenes | Storage | `data/storage/<bucket>/` (`/api/local/storage/...`) |
| `assign_ncf` | Función SQL | Transacción atómica en `engine.ts` |
| Triggers | Postgres | Reembolsos y estadísticas de cliente como triggers SQLite; auditoría, `restaurant_id` y `order_number` en el motor |

El esquema está en `src/lib/localdb/schema.ts`.

## Revisión del código

Ver [docs/REVISION.md](docs/REVISION.md).
