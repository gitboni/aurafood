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

En modo Supabase, ejecuta además una vez en el SQL Editor:

- `supabase-pos-payments.sql`: pagos mixtos y ranking de más vendidos del POS.
- `supabase-production.sql`: rendimientos, unidades de compra y preparaciones (página Producción).
- `supabase-cash.sql`: conteo por billetes en el corte y cierre del día.
- `supabase-cashier-pins.sql`: códigos de cajero (requiere `pgcrypto`, activa por defecto en Supabase).
- `supabase-manager-pin.sql`: PIN del gerente cifrado y comprobado en el servidor (mueve los PIN existentes).
- `supabase-table-qr.sql`: código propio por mesa para el QR y la opción "Exigir el QR de la mesa".
- `supabase-printers.sql`: impresoras de red y cola de impresión (ver "Impresión").
- `supabase-order-payment.sql`: cobro separado del estado de cocina (`paid_at`) y factura única al cobrar una mesa (`invoice_order_id`).
- `supabase-service-calls.sql`: llamadas desde la mesa (mesero / cuenta) y tiempo real del catálogo para los agotados en vivo del menú.
- `supabase-qr-orders.sql`: quita el permiso de crear pedidos directamente desde el menú público. Ejecútalo **después** de desplegar la versión que usa `/api/orders/qr`.

En Vercel, define `APP_TIMEZONE` (por defecto `America/Santo_Domingo`) para la exportación de reportes.

## Caja: turnos, corte y cierre del día

0. **Código de cajero:** en Panel → Usuarios se asigna a cada persona un código de 4 a 6 dígitos (único, guardado cifrado). En el POS, la caja pregunta "¿Quién está en la caja?", muestra "Caja de: Nombre" y trabaja con el turno de esa persona aunque el equipo use otra sesión. **Cambiar** bloquea la caja y pide otro código; se bloquea sola tras 15 minutos sin uso. Mientras no haya códigos asignados, se puede continuar con el usuario de la sesión.
1. **Abrir turno:** al entrar al POS, cada cajero abre su caja con el fondo inicial. Sin turno no se puede vender.
2. **Durante el turno:** botón **Caja** en el POS → entradas y salidas de efectivo (con motivo). Las ventas y los cobros de pedidos QR quedan en el turno de quien cobra.
3. **Corte de caja:** Caja → Cerrar turno. Se cuenta por billetes y monedas (o el total), se muestra el esperado y la diferencia; un sobrante o faltante exige explicarlo. Se imprime el corte con espacio para firmas.
4. **Supervisión:** Panel → Corte de caja muestra las cajas abiertas de todos los cajeros (un supervisor puede hacer el corte) y el historial con reimpresión.
5. **Reporte de cajeros:** Panel → Reporte de cajeros. Por rango de fechas (hoy, ayer, 7 días, mes o personalizado): turnos, órdenes, ventas por forma de pago, descuentos, reembolsos, anuladas, ticket medio y diferencias de caja de cada cajero, con la fila consolidada; se despliega cada cajero para ver y reimprimir sus cortes; exporta CSV.
6. **Cierre del día (reporte Z):** lista los días con ventas pendientes de cerrar (también días anteriores) y el historial de cierres. Panel → Cierre del día. Consolida ventas por forma de pago, ITBIS, descuentos, propinas, reembolsos, anulaciones, cortes por cajero, NCF emitidos y productos más vendidos. No deja cerrar con cajas abiertas, avisa de ventas fuera de turno y de pedidos QR sin cobrar, y guarda una foto que no se puede modificar.

En modo SQLite estas columnas y tablas se crean solas al arrancar.

## Flujo de una orden

- **POS:** se cobra al crearla (queda cobrada) y pasa a cocina: Recibido → Preparando → Listo → Entregado.
- **Pedido QR:** entra sin cobrar y cocina lo prepara igual. En el POS, pestaña **Órdenes QR** (filtro **Por cobrar** por defecto, con el número en la pestaña), se cobra uno o la **mesa completa**:
  - una sola factura y **un solo NCF** por cobro; las demás cuentas quedan enlazadas a esa factura;
  - nunca se cobra dos veces: si otra caja ya lo cobró, se avisa y no se gasta NCF;
  - cobrar no saca el pedido de cocina: solo pasa a Entregado si ya estaba Listo;
  - los cobrados muestran **Reimprimir** (misma factura y NCF);
  - también aparecen los pedidos de días anteriores que siguen sin cobrar.

## Impresión (impresoras térmicas de red)

Panel → **Impresoras**. Cada impresora tiene IP, puerto (9100), papel de 58 u 80 mm y qué imprime:

- **Facturas:** salen solas al cobrar (POS o pedido QR), con apertura de la **gaveta** en efectivo. Si se imprime otra vez sale como **COPIA** y no abre la gaveta.
- **Comandas:** cada pedido nuevo (caja o QR) se imprime **una sola vez** en cada estación. Con categorías se reparte: por ejemplo Cocina = todo menos Bebidas, Bar = Bebidas. Los combos muestran a cada estación solo lo que le toca preparar; salen las opciones elegidas y la nota del pedido.
- Cocina tiene **Reimprimir** en cada comanda (sale marcada como REIMPRESIÓN).
- Si una impresora falla (apagada, sin papel, sin red), el trabajo queda en la **cola**, se **reintenta solo** cada 30 s durante 30 min, y el POS, cocina y salón muestran un aviso rojo con **Reintentar**.
- **Probar** imprime una hoja de prueba para comprobar la IP y el ancho de papel.

Imprime el **servidor** (la computadora donde corre AuraFood), así que funciona desde cualquier tablet o teléfono, pero la impresora debe estar en la **misma red** que ese servidor y con **IP fija**. Con la app en Vercel el servidor no llega a la red del local.

Sin impresoras de red, sigue disponible la impresión USB desde Chrome y el diálogo del navegador.

## Menú del cliente (QR)

- **Llamar al mesero / Pedir la cuenta:** botones en el menú y en el seguimiento. El personal los ve en la campana de la barra superior del POS, cocina y salón (con sonido), y los marca como atendidos.
- **Agotados en vivo:** si se agota un producto o combo, desaparece del menú al instante y se quita del carrito con un aviso.
- **Mis pedidos:** el teléfono recuerda los pedidos recientes (estado, ver, **Repetir** con los precios de hoy) y el nombre, teléfono y mesa del cliente.
- **Pedir algo más:** desde el seguimiento vuelve al menú con la mesa puesta.
- **QR por mesa (seguro):** Panel → Mesas → **QR de todas** imprime un QR por mesa con un código propio (`?t=...`). El menú sabe la mesa y el cliente no puede cambiarla; pedidos y llamadas usan la mesa del código. Si se filtra una foto del QR, **Cambiar código** invalida el anterior. En Ajustes, **Exigir el QR de la mesa** obliga a escanearlo para pedir y llamar.
- **Frenos:** 6 pedidos válidos cada 10 min por teléfono y 10 llamadas cada 10 min; las opciones obligatorias (p. ej. término de la carne) y el máximo por grupo se validan en el servidor.
- **Aviso cuando esté listo:** sonido, vibración y título de la pestaña (y notificación si el navegador la permite) cuando cocina marca el pedido como listo.

## Producción e inventario

- **Rendimiento %** por insumo: las recetas guardan la cantidad neta y el sistema descuenta y cuesta la bruta (con merma).
- **Unidad de compra** (saco, caja…) con su factor: se compra en sacos y se descuenta en gramos.
- **Costo promedio ponderado** en cada compra.
- **Preparaciones** (salsas, masas…): sub-receta por lote; producir descuenta los componentes y suma la preparación al stock.
- **Conteo físico**: stock teórico vs real, diferencia en unidades y en dinero, y ajuste registrado en Movimientos.
- Los **combos** descuentan la receta de cada producto incluido.

Los cálculos están en `src/lib/production.ts` y se prueban con `npm test`.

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
