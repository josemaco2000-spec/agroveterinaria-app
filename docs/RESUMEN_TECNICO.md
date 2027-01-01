# 🌾 Agrovet Campo Alto — Resumen Técnico del Proyecto

**Sistema Integral de Punto de Venta (POS) Offline-First, Control de Lotes FEFO e Inventario Multi-Ubicación para Agroveterinarias**

---

## 📌 1. Descripción General
**Agrovet Campo Alto** es una plataforma web desarrollada para solventar los retos operativos específicos del sector agropecuario y veterinario:
- **Fraccionamiento de productos:** Venta por dosis, mililitros, gramos, libras o presentaciones completas (litros, sacos, frascos).
- **Gestión de caducidades con FEFO (*First Expired, First Out*):** Despacho prioritario de lotes más próximos a vencer.
- **Inventario Multi-Ubicación:** Separación estricta entre *Bodega Central* (almacén de recepción) y *Área de Venta* (punto de despacho del POS) con traslados atómicos.
- **Punto de Venta (POS) que funciona sin internet:** la caja no puede detenerse por un corte de conexión. El POS vende, cobra e imprime con el catálogo y el stock cacheados localmente, y sincroniza solo cuando vuelve la red.
- **Gestión de Clientes & Crédito:** Registro de clientes, límites de crédito, saldos pendientes e historial de abonos.
- **Cierre y Arqueo de Caja:** Apertura de turno, conciliación de montos recaudados y corte de turno (también operable offline).
- **Compras y Proveedores:** Entrada de mercancía a bodega con actualización de costos unitarios y registro de números de lote.

---

## 🛠️ 2. Stack Tecnológico

| Componente | Tecnología | Descripción / Propósito |
| :--- | :--- | :--- |
| **Frontend Core** | HTML5 + JavaScript ES6+ (ESM) | Arquitectura modular nativa sin herramientas de compilación pesadas, facilitando mantenimiento y despliegues ligeros. |
| **Estilos & UI** | Tailwind CSS (compilado localmente vía Tailwind CLI) + Vanilla CSS | Sistema de diseño de alta gama con soporte para **Modo Oscuro / Modo Claro** con persistencia en `localStorage`, **Glassmorphism**, y paleta temática *Forest & Emerald*. |
| **BaaS / Backend** | Supabase (PostgreSQL 15+) | Base de datos relacional, autenticación de usuarios (Supabase Auth), Row Level Security (RLS), vistas y funciones almacenadas (PL/pgSQL) `SECURITY DEFINER` para toda la lógica transaccional. |
| **Cliente de BD** | `@supabase/supabase-js` (v2, vendorizado localmente en `src/vendor/`) | Comunicación asíncrona segura mediante tokens JWT. |
| **Persistencia local / Offline** | Dexie 4 (IndexedDB), vendorizado en `src/vendor/` | Base de datos local del dispositivo: catálogo, stock por ubicación/lote, clientes y la cola de sincronización. |
| **PWA / App Shell** | Service Worker (`src/sw.js`) + `manifest.json` | App instalable; cachea el shell de todas las pantallas para que cargue sin red; versión de caché autogenerada por `scripts/build-sw.js` a partir de un hash del contenido. |
| **Pruebas** | Node (scripts propios) + `@electric-sql/pglite` + Playwright | Ver sección 6 — las RPC se prueban contra Postgres real (WASM), no contra mocks. |
| **Tipografía & Assets** | Google Fonts (`Plus Jakarta Sans`, `Inter`) | Tipografía moderna de alta legibilidad para terminales POS e interfaces administrativas. |

---

## 🏛️ 3. Arquitectura de Base de Datos y Lógica de Negocio

El modelo de datos y las funciones transaccionales se gestionan mediante migraciones SQL numeradas y versionadas en [`supabase/`](../supabase) (actualmente 35, ver sección 6). Toda regla de negocio crítica vive en el servidor (PL/pgSQL `SECURITY DEFINER`), nunca solo en el cliente.

```mermaid
erDiagram
    UBICACIONES ||--o{ MOVIMIENTOS_INVENTARIO : almacena
    PRODUCTOS ||--o{ PRESENTACIONES : fracciona
    PRODUCTOS ||--o{ LOTES : tiene
    PRODUCTOS ||--o{ MOVIMIENTOS_INVENTARIO : audita
    LOTES ||--o{ MOVIMIENTOS_INVENTARIO : registra
    CLIENTES ||--o{ VENTAS : compra
    VENTAS ||--o{ DETALLE_VENTAS : contiene
    PRESENTACIONES ||--o{ DETALLE_VENTAS : referencia
    PROVEEDORES ||--o{ COMPRAS : suministra
    COMPRAS ||--o{ DETALLE_COMPRAS : desglosa
    VENTAS ||--o{ CONFLICTOS_INVENTARIO : puede_generar
```

### Principales Reglas y Mecanismos de Backend:

1. **Control de Acceso Basado en Roles (RLS):**
   - Tabla `perfiles` ligada a `auth.users`.
   - **`admin`**: Acceso completo (costos de productos, compras, reportes, usuarios, auditoría Kardex, conciliación de conflictos offline).
   - **`vendedor`**: Acceso limitado a terminal POS, consulta y creación de clientes, y arqueo de caja de su propio turno.
2. **Fraccionamiento de Productos (`productos` y `presentaciones`):**
   - Cada producto define su `unidad_base` (ej. `ml`, `gramos`, `dosis`, `unidad`).
   - Cada presentación define un `factor_conversion` respecto a la unidad base (ej. *Frasco 1 Litro* = factor 1000; *Jeringa 5 ml* = factor 5).
3. **Despacho Automático FEFO (`procesar_salida_fefo`):**
   - Función PL/pgSQL que deduce el stock consumido en una venta priorizando los lotes con fecha de caducidad más cercana que se encuentren físicamente en el *Área de Venta*.
4. **Inventario Multi-Ubicación y Traslados Atómicos (`realizar_traslado_inventario`):**
   - Ubicaciones por defecto:
     - `11111111-1111-1111-1111-111111111111`: **Bodega Central** (`almacenamiento`).
     - `22222222-2222-2222-2222-222222222222`: **Área de Venta** (`punto_venta`).
   - Genera transacciones atómicas de salida e ingreso vinculadas por un `traslado_id`.
   - Vistas dinámicas `v_stock_lotes_ubicacion` y `v_stock_productos_ubicacion` con alertas de stock mínimo (`stock_minimo_ubicacion`).
5. **Kardex y Auditoría Continua (`movimientos_inventario`):**
   - Registra todo movimiento: `ENTRADA_COMPRA`, `SALIDA_VENTA`, `TRASLADO_SALIDA`, `TRASLADO_ENTRADA`, `AJUSTE_POSITIVO`, `AJUSTE_NEGATIVO`, `MERMA_VENCIDO`.
   - El `INSERT` directo está bloqueado (migración 16): solo las RPC pueden escribirlo.
6. **Concurrencia (`pg_advisory_xact_lock`):**
   - Toda operación que toca stock (venta, traslado, ajuste) toma un candado por `(producto_id, ubicación)` antes de leer/escribir, para que dos cajas o dispositivos no vendan el mismo stock físico a la vez.

---

## 🔌 4. Procedimiento de Registro: Modo Online vs. Offline

Todo el peso del proyecto desde la migración 27 está en garantizar que **una venta real, ya cobrada y entregada en el mostrador, nunca se pierda ni se duplique**, con o sin internet en el momento de hacerla.

### 4.1 Identidad local del dispositivo y la cola (`src/db.js`, `src/sync-queue.js`)
- Cada navegador/dispositivo genera una sola vez un `device_id` (UUID) persistido en IndexedDB (tabla `meta_sync`); todas las pestañas del mismo navegador comparten ese id.
- Cada operación hecha sin red (venta, ajuste de inventario, cierre de caja) se encola en `sync_queue` con: `local_id` propio, `device_id`, `usuario_id` real, `fecha_operacion` real, `dependencias` (ej. "crear cliente" antes de la "venta a crédito" que lo referencia), reintentos y errores.
- Un **lease** (`lease_owner`/`lease_hasta`, 5 min) evita que dos pestañas del mismo dispositivo procesen el mismo ítem a la vez; un `BroadcastChannel` avisa a las demás pestañas cuando la cola cambia.
- Los ítems ya sincronizados **no se borran** (quedan con estado `sincronizado`): sirven para resolver dependencias y como auditoría local.
- La sesión de usuario también funciona offline (`auth-local.js` / `auth-guard.js`): se valida contra un hash de contraseña cacheado localmente, con expiración de 16h, en vez de un flag inseguro editable desde consola (así se hacía antes de la Fase 2).

### 4.2 Registro de una venta — `registrar_venta_pos` (RPC, migración 35 vigente)
Una sola función en el servidor atiende los dos modos:

**Modo `online`** (hay red al momento de cobrar):
1. Valida sesión, ítems no vacíos, y que la ubicación sea tipo `punto_venta`.
2. El precio del ticket debe coincidir con el precio vigente del catálogo (si cambió, rechaza y pide recargar: la venta aún no se ha entregado).
3. Si es a crédito, bloquea la fila del cliente (`FOR UPDATE`) y valida el límite antes de cobrar.
4. Descuenta stock con FEFO estricto; **si falta stock, se revierte toda la transacción.**

**Modo `offline`** (lo usa solo la cola, al recuperar conexión):
1. La venta ya ocurrió: se conserva el **autor real** (no quien sincroniza) y la **fecha real** de la operación. Solo un admin puede sincronizar en nombre de otro usuario (error `42501` en caso contrario).
2. El **precio cobrado se respeta siempre**, aunque el catálogo haya cambiado mientras el dispositivo estaba offline; el precio vigente del servidor se guarda aparte (`precio_catalogo`) solo para auditoría.
3. Si al sincronizar ya no hay stock suficiente (otro dispositivo vendió lo mismo mientras este estaba offline), **la venta NO se revierte**: se descuenta lo que sí existe — primero los lotes que el POS eligió localmente por FEFO, luego FEFO de servidor, luego stock sin lote — y el faltante se registra en `conflictos_inventario` (`estado = 'pendiente'`) para que un admin lo concilie manualmente. Nunca se genera stock negativo.
4. **Idempotencia:** cada venta lleva su `local_id` único con candado transaccional propio; un reintento de la cola por una respuesta cortada devuelve la venta ya creada en vez de duplicarla.

El mismo patrón (idempotencia por `local_id`, modo online/offline, conciliación de fallos) se aplica también a **ajustes/mermas de inventario** (migraciones 26, 28, 29) y a **cierres de caja**.

### 4.3 Conciliación
- `conflictos_inventario`: faltantes de stock detectados al sincronizar una venta offline — solo lectura/resolución por admin, nunca se resuelve solo.
- `ventas_offline_fallidas` / `movimientos_offline_fallidos`: constancia server-side de operaciones que el servidor rechazó de verdad (no por falta de stock), para que no desaparezcan silenciosamente de la cola.

---

## 📂 5. Estructura de Módulos del Proyecto

```
agroveterinaria-app/
│
├── README.md                              # Resumen técnico (este mismo contenido)
├── docs/RESUMEN_TECNICO.md                # Copia del resumen técnico para consulta rápida
│
├── src/
│   ├── index.html / app.js                # Login, autenticación y enrutamiento por rol
│   ├── db.js                               # Esquema IndexedDB (Dexie): cache de catálogo/stock + cola de sync + device_id
│   ├── auth-guard.js / auth-local.js       # Sesión compartida entre páginas, con respaldo offline (hash local + expiración)
│   ├── sync-queue.js                       # Cola genérica de escrituras offline (ventas, ajustes, cierres): lease, dependencias, idempotencia
│   ├── sync-catalogo.js                    # Descarga/actualiza el catálogo y stock local para operar sin red
│   ├── venta-offline.js                    # Lógica de venta cuando el POS no tiene conexión
│   ├── pwa-register.js / sw.js             # Registro del Service Worker y app shell cacheable (PWA instalable)
│   │
│   ├── [MÓDULOS DE ADMINISTRADOR]
│   ├── admin.html / admin.js               # Dashboard general y KPIs de rendimiento
│   ├── inventario.html / inventario.js     # Catálogo de productos, presentaciones, lotes y traslados
│   ├── kardex.html / kardex.js             # Auditoría completa de movimientos de inventario
│   ├── pos.html / pos.js                   # Punto de Venta (versión administrador)
│   ├── compras.html / compras.js           # Registro de compras a proveedores e ingreso a bodega
│   ├── clientes.html / clientes.js         # Gestión de clientes, líneas de crédito y abonos
│   ├── cierre.html / cierre.js             # Arqueo de caja y cierres de turno completos
│   ├── facturacion.html / facturacion.js   # Facturación manual y vinculación con documentos SAT
│   ├── empleados.html / empleados.js       # Administración de usuarios y roles
│   │
│   ├── [MÓDULOS DE CAJERO / VENDEDOR — subset restringido al Área de Venta]
│   ├── cajero-home.html / cajero-home.js         # Panel simplificado para vendedor
│   ├── cajero-pos.html / cajero-pos.js           # POS optimizado, funciona offline
│   ├── cajero-clientes.html / cajero-clientes.js # Consulta rápida de clientes y crédito
│   ├── cajero-cierre.html / cajero-cierre.js     # Arqueo de caja del turno del cajero
│   │
│   ├── assets/ · styles/ · vendor/         # Logotipos, Tailwind compilado, librerías vendorizadas (supabase-js, dexie)
│   └── test_*.js / check_catalog_duplicates.js   # Scripts de validación puntual de inventario/traslados/catálogo
│
├── tests/                                  # Suite automatizada (ver sección 6)
│   ├── fase0-offline.test.js
│   ├── fase1-pos-offline.test.js
│   ├── fase1-rpc-ventas.test.js
│   └── helpers/pg-supabase.js              # Levanta Postgres real (PGlite) y corre las migraciones reales
│
├── scripts/build-sw.js                     # Genera el hash de versión del Service Worker en cada build
│
└── supabase/                                # Migraciones SQL ordenadas cronológicamente (ver sección 6)
```

---

## 🧱 6. Migraciones SQL (`supabase/`)

| # | Migración | Qué resuelve |
| :-- | :-- | :-- |
| 01 | `schema_inicial` | Extensiones y base del esquema. |
| 02 | `roles_y_seguridad` | Tabla `perfiles` ligada a `auth.users`, roles admin/vendedor. |
| 03 | `cierres_caja` | Arqueos de caja. |
| 04 | `kardex_fefo` | Lotes y kardex con despacho FEFO. |
| 05 | `clientes_credito` | Clientes y crédito. |
| 06 | `ventas_credito_cliente` | Vincula ventas a cliente/finca/tipo de pago. |
| 07 | `proveedores_compras` | Proveedores y compras. |
| 08 | `fix_rls_recursion` | Función `es_admin()` para evitar recursión de RLS en `perfiles`. |
| 09 | `tres_capas_impuestos_y_reportes` | Impuestos (SAT GT) y reportes financieros. |
| 10 | `separar_medicion_presentaciones` | Separa unidad base de las presentaciones de venta. |
| 11 | `inventario_multi_ubicacion` | Bodega Central / Área de Venta y traslados. |
| 12 | `fix_traslado_atomico` | Traslado atómico Bodega ⇄ Área de Venta. |
| 13 | `fix_venta_pos_atomica` | Venta POS atómica (primera versión de `registrar_venta_pos`). |
| 15 | `indices_rendimiento` | Índices de rendimiento. |
| 16 | `bloquear_insert_directo_movimientos` | Cierra el `INSERT` directo al kardex: solo vía RPC. |
| 17–20 | `cerrar_rls_*` | Endurecimiento de RLS en compras, ventas, clientes/fincas/pagos. |
| 21 | `cerrar_fuga_pin_perfiles` | Cierra fuga de `pin_autorizacion` en `perfiles`. |
| 22 | `unificar_advisory_lock` | Unifica la clave de `pg_advisory_xact_lock` entre venta y traslado. |
| 23 | `rpc_crear_producto_atomico` | RPC transaccional para crear producto completo. |
| 24 | `documentar_funciones_columnas_huerfanas` | Documentación de objetos ya existentes en producción. |
| 25 | `fix_stock_sin_lote_y_tipos_ajuste` | Corrige visibilidad de stock sin lote y tipos de ajuste. |
| 26 | `rpc_ajustes_mermas_inventario` | RPC para registrar ajustes y mermas. |
| 27 | `conciliacion_ventas_offline` | Primer mecanismo de conciliación de ventas offline no sincronizadas. |
| 28 | `idempotencia_ventas_ajustes` | Idempotencia por `local_id` para venta y ajuste. |
| 29 | `conciliacion_ajustes_offline` | Conciliación de ajustes/mermas offline fallidos. |
| 30–31 | `preview_antes_de_limpiar` / `limpieza_total_datos_prueba` | Scripts manuales de diagnóstico/limpieza de datos de prueba (excluidos de la suite de pruebas). |
| 32 | `fix_ambiguedad_overloads_venta_ajuste` | Corrige ambigüedad de sobrecarga de función. |
| 33 | `seguridad_rpc_venta_ajuste_y_vendedor` | Autor real de la venta, validación de precio vigente en modo online. |
| 34 | `auditoria_operaciones_offline` | Auditoría multi-dispositivo de operaciones offline (Fase 0). |
| 35 | `ventas_offline_conflictos_stock` | Vigente: modo online/offline en `registrar_venta_pos`, `conflictos_inventario` (Fase 1). |

---

## 🧪 7. Estrategia de Pruebas

- Las funciones RPC (`registrar_venta_pos`, ajustes, traslados) se prueban con **`@electric-sql/pglite`**: un Postgres real compilado a WASM, sobre el que se ejecutan **las migraciones reales de `supabase/`** en orden (excepto las 30/31, que son scripts manuales de limpieza). Esto prueba el comportamiento tal como quedaría en producción, no una simulación.
- `auth.uid()` se emula leyendo un setting de sesión (`test.uid`) para "iniciar sesión" como un usuario concreto dentro de la prueba.
- `tests/fase0-offline.test.js`, `tests/fase1-rpc-ventas.test.js` y `tests/fase1-pos-offline.test.js` cubren la cola offline, la idempotencia y los conflictos de stock.
- `src/test_stock_validation.js` y `src/test_traslados_multi_ubicacion.js` son scripts adicionales de validación de inventario/traslados.
- `npm test` corre toda la suite en secuencia.

---

## ⚡ 8. Fortalezas Operativas y de Seguridad

1. **Cero Desfases de Stock Físico vs. Virtual:** La separación entre *Bodega* y *Área de Venta* impide que un cajero venda mercancía que aún está guardada o embalada en bodega sin haber sido trasladada.
2. **Cero Mermas por Vencimiento Imprevisto:** El algoritmo FEFO asegura que el primer lote en vencer sea el primero en descontarse al cobrar.
3. **La caja nunca se detiene:** el POS opera sin red con catálogo, stock y sesión cacheados localmente, y sincroniza de forma automática e idempotente al recuperar conexión, sin duplicar ni perder ventas.
4. **Ninguna venta ya entregada se pierde por falta de stock al sincronizar:** el faltante queda documentado en `conflictos_inventario` para conciliación manual, en vez de revertir una venta que ya ocurrió en el mostrador.
5. **Resiliencia e Integridad Transaccional:** Las transacciones críticas están implementadas directamente en PostgreSQL (`SECURITY DEFINER` + `pg_advisory_xact_lock`), evitando estados inconsistentes por desconexiones, pestañas múltiples o fallos del navegador del cliente.
6. **Experiencia de Usuario:** Interfaz rápida, soporte para lectores de código de barras, atajos de teclado, impresión de tickets y app instalable (PWA).
