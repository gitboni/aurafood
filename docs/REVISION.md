# Revisión de AuraFood — 23/11/2026

Revisión hecha al traer el repo `gitboni/aurafood` (rama `main`, commit `cf00b9e`) a esta máquina y añadirle la base de datos SQLite local.

**Estado de partida:** Next.js 16.2.7 + Supabase, ~18.000 líneas, 201 consultas a la base. `tsc` compila sin errores; `eslint` reporta 45 errores y 27 avisos.

## Corregido en este cambio

| # | Gravedad | Problema | Arreglo |
|---|---|---|---|
| 1 | **Alta** | `POST /api/inventory/consume` no pedía sesión, usaba la service role y se fiaba de la lista de productos enviada. Cualquiera podía descontar stock de cualquier restaurante. | Ahora solo acepta `order_id`, lee los productos de la orden en la base, toma el restaurante de la orden y solo descuenta una vez por orden. |
| 2 | **Alta** | El webhook de MercadoPago aceptaba peticiones sin firmar si no había `MERCADOPAGO_WEBHOOK_SECRET`, así que cualquiera podía marcar una orden como pagada. La firma se comparaba con `!==` (vulnerable a ataques de tiempo). | Sin secreto responde 503. La firma se compara con `timingSafeEqual`. |
| 3 | Media | `stock_movements` se insertaba sin `restaurant_id`. Tras la migración SaaS (NOT NULL) fallaba en silencio: no quedaba historial de consumo. | Se inserta con el `restaurant_id` de la orden. |
| 4 | Baja | `src/middleware.ts` está obsoleto en Next 16. | Renombrado a `src/proxy.ts` (corre en Node). |
| 5 | Baja | `.claude/launch.json` apuntaba a la ruta de otro equipo (`C:\Users\Usuario\...`). | Ruta corregida. |

## Pendiente en Supabase (el modo local ya lo resuelve)

Solo se puede comprobar viendo la base de Supabase real de AuraFood, que no está en la cuenta con la que se hizo esta revisión. Lo que sigue se deduce de los `.sql` del repo:

1. **El menú público podría leer órdenes de todos los restaurantes.** `supabase-saas-patch2.sql` deja que un anónimo lea cualquier orden con `source = 'qr'`, sin filtrar por restaurante, incluidos nombre y teléfono del cliente. Hay que añadir el filtro por `restaurant_id`.
2. ~~**El PIN de gerente viaja al navegador.**~~ Resuelto: tabla privada `manager_pins` con hash y RPC `verify_manager_pin` (`supabase-manager-pin.sql`).
3. **Clientes con teléfono único global.** `customers.phone` es `UNIQUE` en toda la tabla, así que un mismo teléfono no puede ser cliente de dos restaurantes, y el `upsert` del POS falla en el segundo. Debería ser `UNIQUE (restaurant_id, phone)`.
4. **`settings.id` sigue siendo `int DEFAULT 1` y clave primaria.** Si nadie lo cambió a mano, el segundo restaurante que se registre no puede crear sus ajustes (`signup/actions.ts` ignora ese error).
5. **Las políticas `*_read` dependen de `current_restaurant_id()`, que para un anónimo devuelve NULL.** Según los `.sql`, el menú QR anónimo no vería productos. Si en producción sí funciona, las políticas reales difieren del repo: hay que exportarlas.

## Pendiente (no tocado)

- **Esquema incompleto en el repo.** No hay SQL para `orders`, `order_items`, `products`, `categories`, `floor_tables`, `cash_movements`, `ncf_sequences` ni para la función `assign_ncf`. Con el repo solo no se puede recrear la base de Supabase. Hay que exportar el esquema real (`supabase db dump`). La versión local reconstruida está en `src/lib/localdb/schema.ts`.
- ~~**Contraseñas temporales con `Math.random()`.**~~ Resuelto: `randomPassword()` con `crypto.randomBytes`.
- ~~**El menú QR confía en el total que envía el cliente.**~~ Resuelto: `/api/orders/qr` calcula precios, modificadores y propina en el servidor (`src/lib/qr-order.ts`); el pago online lee la orden guardada; los anónimos ya no insertan órdenes directamente (`supabase-qr-orders.sql`).
- ~~**Exportación de reportes en UTC.**~~ Resuelto: días y horas en la zona del restaurante (`src/lib/tz.ts`); CSV con comillas escapadas, sin fórmulas y con BOM para Excel.
- **Moneda de MercadoPago** fija en `MXN` en `api/payments`. Revisar según el país de la cuenta.
- **`public/demo-images/papas.jpg` no es una imagen** (es un HTML guardado con extensión .jpg). Los datos demo locales ya no la usan.
- **La gestión NCF solo existe en `/admin/ncf`.** No hay `/r/<slug>/admin/ncf` como en el resto del panel.
- **45 errores de lint previos**, casi todos de las reglas nuevas de React (`set-state-in-effect`, dependencias de hooks). No impiden compilar.

## Modo SQLite: qué se probó

Con `npm run dev` y la base recién creada:

- Menú QR anónimo → pedido → seguimiento del pedido en tiempo real mientras cocina cambia el estado.
- Login con contraseña incorrecta (rechazado) y correcta, con redirección por rol (cocina → `/kitchen`, admin → `/admin/menu`).
- Admin: alta de producto con etiquetas y calorías, auditoría automática, subida de imagen, guardado de ajustes (upsert).
- POS: orden con cliente (upsert por teléfono), NCF B02 correlativo, recibo con ITBIS y descuento de inventario por receta.
- Super-admin: panel global, listado de usuarios con email y último login, detalle de restaurante.
- Registro de un restaurante nuevo desde `/signup` y aislamiento: su admin no ve ni puede borrar datos de otro restaurante.
- Acceso anónimo directo a la API: no puede leer perfiles, usuarios ni turnos, ni modificar productos, crear órdenes de caja, pedir NCF, subir archivos o salirse de la carpeta de imágenes. Los nombres de columna maliciosos se rechazan.
- Las 23 páginas del panel y del super-admin responden 200 en el servidor. En las 15 de admin, cocina, sala y pantalla no hubo consultas fallidas al recorrerlas. `tsc`, `eslint` (archivos nuevos) y `next build` pasan.

**Límites del modo local:** un solo servidor (`next start` en un equipo); no es apto para Vercel. `like` e `ilike` no distinguen mayúsculas. No incluye migración de datos desde Supabase.
