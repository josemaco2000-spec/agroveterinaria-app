# Auditoría inicial del proyecto — Registro de productos

**Proyecto:** Agrovet Campo Alto
**Fecha:** 16 de noviembre de 2026
**Alcance:** registro y edición de productos, presentaciones, lotes y flujos de inventario relacionados.
**Usuario principal considerado:** el dueño de la agroveterinaria; conoce el negocio, pero no se siente cómodo con interfaces tecnológicas complejas.

> La auditoría se hizo leyendo el código sin modificar archivos. Cada afirmación sale del código. Lo que es una suposición está marcado como **Hipótesis** y hay que validarlo con el dueño.

**Resumen:** el formulario de alta tiene un fallo de diseño de fondo. Pide el **stock, el costo y el precio en la unidad más pequeña** (ml, libra, dosis), pero no lo avisa. Además, la pantalla de inventario no permite editar el nombre, el precio, el costo, el código ni la categoría de un producto ya creado.

---

## 1. Pantallas y funciones que intervienen

| Pieza | Dónde | Qué hace |
|---|---|---|
| Modal "Registrar Nuevo Producto" | `src/inventario.html` (modal `modal-producto`) | El formulario de alta |
| Guardar | submit de `form-producto` en `src/inventario.js` | Sube la imagen a Storage y luego llama a la RPC `crear_producto_completo` |
| RPC `crear_producto_completo` | `supabase/23_rpc_crear_producto_atomico.sql` | En una sola transacción crea: producto, costo, lote opcional, movimiento `ENTRADA_COMPRA` en **Bodega Central** y una presentación con factor 1 |
| Calculadora de margen | `actualizarCalculadoraMargen` en `src/inventario.js` | Calcula entre costo, margen y precio |
| Modal Presentaciones | `abrirModalPresentaciones`, `cargarPresentaciones`, submit de `form-presentacion`, `eliminarPresentacion` | Inserta y borra filas directamente en `presentaciones` (no hay editar) |
| Auto-reparación | `asegurarPresentacionesDefecto` | Cada vez que carga la lista, crea una presentación a los productos que no tienen ninguna, con precio costo×1.25 o **Q10** |
| Modal Lotes / Kardex | `cargarLotesDeProducto`, `cargarKardexDeProducto` | Solo consulta |
| Traslado | `cargarLotesOrigen` y submit de `form-traslado` → RPC `realizar_traslado_inventario` | Necesario para que el producto aparezca en el POS |
| Compras | `src/compras.js` y RPC `registrar_entrada_compra` (`supabase/07_proveedores_compras.sql`) | Ingresa lotes nuevos y **sobrescribe** el costo |
| Ajustes | `src/kardex.js` → `registrar_ajuste_inventario` | Ajustes y mermas |
| Catálogo del POS | `obtenerCatalogoLocal` en `src/sync-catalogo.js` | Muestra solo productos con stock en el **Área de Venta** |

---

## 2. Recorrido actual, paso a paso

1. **Inventario → "+ Nuevo Producto".** Un solo modal pide 12 campos:
   - Imagen (opcional)
   - Nombre * y Código de barras (opcional)
   - Categoría: 6 opciones fijas
   - Unidad Base: solo `ml`, `dosis`, `libra` o `unidad`
   - Stock Inicial *, No. Lote Inicial * y Fecha de Vencimiento *
   - Régimen IVA
   - Precio Costo *, Margen % y Precio Venta *
2. **Guardar.** Aparece un `alert` que dice "¡Producto, costo, presentación para el POS, lote inicial (FEFO) y Kardex registrados con éxito!".
3. **Presentaciones (botón "⚙️ Presentaciones").** Para vender por frasco o por saco hay que abrir otro modal y escribir Nombre, "Factor de conversión (¿Cuántas ml contiene?)" y Precio. No se puede editar; solo eliminar y volver a crear.
4. **Traslado.** El stock inicial queda en Bodega Central (constante `UUID_BODEGA_CENTRAL` en la RPC). Como la vista `v_stock_productos_ubicacion` hace `CROSS JOIN ubicaciones`, el POS ve 0 en el Área de Venta y no muestra el producto. Hay que entrar a "📦 Realizar Traslado" y elegir origen, destino, producto, lote, cantidad y presentación.
5. **Reposición posterior:** en Compras, lote y vencimiento son obligatorios, y la cantidad se pide como "Cantidad Base".

---

## 3. Puntos de confusión

### Observados en el código

1. **Costo y precio se piden por unidad base, sin decirlo.** La presentación que crea la RPC tiene factor 1 y usa `p_precio_venta`. La venta calcula `costo_unitario = factor × precio_costo` (`supabase/35_ventas_offline_conflictos_stock.sql`). Un frasco de 500 ml con unidad `ml` exige el costo **por ml**. Si el dueño escribe el costo del frasco (Q150), cada ml queda costando Q150.
2. **"Stock Inicial" no muestra la unidad.** Diez frascos de 500 ml deben escribirse como 5000.
3. **La presentación base se llama "Ml" o "Libra".** El nombre sale de `initcap(unidad_base)`. La RPC acepta `p_nombre_presentacion`, pero la interfaz nunca lo envía.
4. **Lote y vencimiento son obligatorios en el HTML** (`required` en `prod-lote` y `prod-vencimiento`). La RPC sí los admite vacíos. Hoy no se puede registrar un machete sin inventarse un lote y una fecha.
5. **No existe edición de producto en ninguna pantalla.** No hay ningún `.update()` sobre `productos`, `productos_costos` ni `presentaciones` en `src/`. Un precio equivocado no se puede corregir.
6. **Borrar una presentación ya vendida falla con un error técnico.** `detalle_ventas.presentacion_id` tiene una FK sin `ON DELETE` (`supabase/01_schema_inicial.sql`), así que Postgres rechaza el borrado y el usuario ve el mensaje crudo. Si el borrado sí procede, las ventas offline con esa presentación fallan al sincronizar con "La presentación … ya no existe".
7. **La calculadora muestra dos porcentajes distintos.** "Margen Objetivo 25%" es sobre el costo, pero la etiqueta junto a él dice "20.0% de venta".
8. **El producto recién creado no aparece en el POS** hasta hacer un traslado (punto 4 de la sección 2), y nada lo avisa.
9. **El historial del Kardex dentro de Inventario etiqueta mal los movimientos.** Todo lo que no es `ENTRADA_COMPRA` aparece como "📤 SALIDA VENTA (FEFO)" con signo −, incluidos `TRASLADO_ENTRADA` y los ajustes positivos.
10. **La auto-reparación inventa precios.** Puede crear presentaciones a Q10 sin que nadie se entere.
11. **"Vencido" puede aparecer un día antes.** `new Date('AAAA-MM-DD')` interpreta la fecha en UTC; en Guatemala (UTC-6) la compara contra el día anterior.
12. **Errores técnicos y jerga.** Los `alert` muestran el mensaje de Postgres (por ejemplo, código de barras duplicado → `duplicate key … productos_codigo_barras_key`). Aparecen términos como "FEFO", "Kardex", "Factor de conversión", "u.base", "Capa de Costos". La lista de inventario no tiene buscador.
13. **Compras reemplaza el costo con el último valor**, sin promediar.

### Hipótesis que hay que validar con el dueño

- **H1:** piensa en "frascos y sacos", no en "ml y libras", al contar stock y costo.
- **H2:** espera vender el producto apenas lo registra, sin hacer traslado. Quizá prefiere que el stock inicial vaya directo al Área de Venta.
- **H3:** muchos productos (herramientas, accesorios) no tienen lote ni vencimiento.
- **H4:** le faltan unidades como gramo, kg, litro o quintal.
- **H5:** los textos de 10 px y el tema oscuro le cuestan en el mostrador.
- **H6:** los productos con lote los registra más desde Compras que desde Inventario.

---

## 4. Lo que no se debe romper

- **`crear_producto_completo` debe seguir siendo la única vía de alta, y atómica.** Sus validaciones: solo admin (`es_admin`), nombre y unidad no vacíos, stock, costo y precio ≥ 0. El lote se crea solo si hay número, fecha y stock > 0. El movimiento `ENTRADA_COMPRA` va a Bodega Central.
- **Unidad base y factor:** el stock, `lotes.stock_actual`, el Kardex y el costo están todos en unidad base. Cada presentación descuenta `cantidad × factor_conversion`. La venta en línea usa el factor del servidor; la offline respeta el factor cobrado.
- **Validación de precio en línea:** `registrar_venta_pos` rechaza si el precio del ticket difiere del catálogo. Cambiar un precio obliga a resincronizar el catálogo (`sincronizarCatalogo`).
- **FEFO y stock por ubicación:** `procesar_salida_fefo` y `realizar_traslado_inventario` (la versión vigente es la de la migración 25, que maneja `lote_id IS NULL`). Se mantienen los `pg_advisory_xact_lock`. `lotes.fecha_vencimiento` es NOT NULL.
- **Kardex:** el INSERT directo en `movimientos_inventario` está bloqueado (migración 16). Todo pasa por RPC.
- **RLS:** solo un admin modifica `productos`, `presentaciones` y `lotes`, y solo un admin ve `productos_costos`.
- **Unicidad:** `codigo_barras UNIQUE`. En compras, el lote se identifica por `(producto_id, numero_lote)`.
- **Ventas offline:** `presentacion_id` y `producto_id` en la cola. No hay que borrar ni rehacer presentaciones que puedan estar en ventas pendientes de sincronizar.
- **Fuera del alcance de UX, pero lo señalo:** `crear_producto_completo` valida `es_admin(p_usuario_id)` con el id que **manda el cliente**, no con `auth.uid()`. Conviene revisarlo aparte.

---

## 5. Propuesta: alta en tres pasos con lenguaje del negocio

La idea es usar la misma RPC y el mismo esquema; solo cambia la forma de preguntar.

**Paso 1 — ¿Qué es?** Nombre, categoría, código de barras opcional, foto opcional.

**Paso 2 — ¿Cómo lo vende?** Tres botones grandes:

- **A. Por pieza.** Unidad base `unidad`. Se pregunta: "¿Cuántas tiene? ¿Cuánto le costó cada una? ¿A cuánto la vende?".
- **B. Por frasco o saco, y también por partes.** Se pregunta: "¿En qué lo mide?" (ml o libra), "¿Cuánto trae un frasco/saco?" (será el factor), "¿Vende por partes?". El stock se pide en **frascos o sacos** y la pantalla hace la conversión, mostrándola: "= 5000 ml".
- **C. ¿Tiene lote y vencimiento?** Sí o No. Solo con "Sí" aparecen el número de lote y la fecha.

**Paso 3 — Precios y resumen.** Se pide el costo **del frasco o saco**; la pantalla lo divide entre el factor antes de enviar `p_precio_costo`. Hay una fila de precio por cada forma de venta. El resumen se escribe en frases: "Vas a vender *Ivermectina 1%* por ml a Q0.60 y por frasco de 500 ml a Q250". Una casilla, marcada por defecto, dice "Pasar todo al mostrador ahora"; si está activa, se llama a `realizar_traslado_inventario` después de crear.

Al guardar se llama a `crear_producto_completo`, con `p_nombre_presentacion` = "Mililitro" / "Libra" / "Unidad", y después se insertan las presentaciones extra. Esa segunda parte no es atómica: si falla, hay que mostrar "El producto quedó creado; falta agregar *Saco 100 lb* — Reintentar". Más adelante se puede ampliar la RPC (es un cambio de función, no de esquema).

### Ejemplos

| | Por unidad | Fraccionable | Con lote y vencimiento |
|---|---|---|---|
| Producto | Machete 18" | Concentrado engorde, saco 100 lb | Vacuna triple bovina, frasco 50 dosis |
| Lo que escribe el dueño | 12 piezas, costó Q45 c/u, vende a Q60, sin vencimiento | 4 sacos, costó Q300 el saco, vende la libra a Q4 y el saco a Q360 | 10 frascos, lote VT-2611, vence 30/06/2027, costó Q200 el frasco, vende la dosis a Q6 y el frasco a Q260 |
| Lo que se envía | `unidad`, stock 12, costo 45, precio 60, sin lote | `libra`, stock 400, costo 3.00, presentación "Libra" a Q4, y además "Saco 100 lb" con factor 100 a Q360 | `dosis`, stock 500, costo 4.00, lote y fecha, presentación "Dosis" a Q6, y además "Frasco 50 dosis" con factor 50 a Q260 |

Además: una **pantalla para editar** nombre, categoría, código y precios de las presentaciones, y para **ocultar** una presentación en lugar de borrarla. La columna `usable_en_venta` ya existe (`supabase/10_separar_medicion_presentaciones.sql`), aunque hoy el POS no la filtra.

---

## 6. Alcance

### Cambiar en la primera etapa

- `src/inventario.html`: reemplazar el modal 1 por el asistente de tres pasos; el modal 2 queda como "Formas de venta" con un editor.
- `src/inventario.js`:
  - el submit del alta: conversión de costo y stock, `p_nombre_presentacion`, presentaciones extra y traslado opcional;
  - la edición de producto y de presentaciones (UPDATE directo, que las políticas de admin ya permiten);
  - errores traducidos a lenguaje claro;
  - las etiquetas del Kardex;
  - el cálculo de la fecha de vencimiento;
  - un buscador;
  - quitar o volver visible `asegurarPresentacionesDefecto`.
- `src/sync-catalogo.js`, solo si se adopta "ocultar en vez de borrar": filtrar `usable_en_venta` en `obtenerCatalogoLocal`, y revisar el equivalente en línea en `pos.js` y `cajero-pos.js`.
- Pruebas: hoy ningún test cubre `crear_producto_completo`. Habría que agregar uno en `tests/` con `helpers/pg-supabase.js`.

### Fuera de la primera etapa

- Migraciones y esquema: nuevas unidades en la base, `fecha_vencimiento` nullable, costo promedio.
- Las RPC de venta, traslado, FEFO y ajuste, y la cola offline (`sync-queue.js`, `venta-offline.js`, `db.js`).
- El flujo de Compras: requiere decidir antes la hipótesis H3 sobre productos sin lote.
- `kardex.js`, el POS y el rediseño visual general (tema, tamaños de letra).
- La validación de `p_usuario_id` frente a `auth.uid()`: va en su propia tarea de seguridad.

Antes de implementar, convendría que el dueño confirme las hipótesis H1, H2 y H3, porque de ellas dependen el paso 2 del asistente y el traslado automático.
