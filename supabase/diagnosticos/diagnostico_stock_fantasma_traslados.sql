-- =================================================================
-- DIAGNÓSTICO (SOLO LECTURA): stock fantasma por traslados repetidos
-- =================================================================
-- NO ES UNA MIGRACIÓN. No modifica datos: solo contiene SELECT / WITH.
-- Está fuera de la carpeta raíz de migraciones a propósito (el ejecutor
-- de pruebas y el despliegue solo toman supabase/NN_*.sql).
--
-- CÓMO EJECUTARLO
-- - psql: el bloque completo corre dentro de una transacción de SOLO
--   LECTURA (BEGIN READ ONLY ... ROLLBACK): cualquier escritura fallaría.
-- - Editor SQL de Supabase: muestra solo el último resultado, así que
--   copie y ejecute cada consulta (D0 … D6) por separado.
--
-- CONTEXTO
-- realizar_traslado_inventario (migración 25) "regulariza" cuando el saldo
-- del lote o del stock sin lote en Bodega es exactamente 0: inserta un
-- ENTRADA_COMPRA por lotes.stock_actual o productos.stock_base, que son
-- totales de todas las ubicaciones. Repetir un traslado ya hecho crea
-- stock que no existe. Huella de esa inserción en el Kardex:
--   tipo ENTRADA_COMPRA, referencia_id NULL, traslado_id NULL, en Bodega,
--   con la MISMA created_at (NOW() de la misma transacción) que un
--   TRASLADO_SALIDA del mismo producto y lote.
-- =================================================================

BEGIN TRANSACTION READ ONLY;

-- -----------------------------------------------------------------
-- D0. ¿Producción coincide con lo que se probó en el repositorio?
-- Qué buscar:
--  - D0a: el texto de la función debe contener "v_stock_origen = 0 AND
--    p_ubicacion_origen_id = '11111111-...'" y leer lotes.stock_actual /
--    productos.stock_base (versión 25). Si difiere, avise antes de seguir.
--  - D0b: nombre real de la columna de fecha en productos_costos
--    ('actualizado_en' según el repo; registrar_entrada_compra usa
--    'updated_at'). Si NO existe 'updated_at', las compras de reposición
--    de productos con costo fallan hoy.
-- -----------------------------------------------------------------
SELECT p.oid::regprocedure AS firma, pg_get_functiondef(p.oid) AS definicion
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'realizar_traslado_inventario';

SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'productos_costos'
ORDER BY ordinal_position;

-- -----------------------------------------------------------------
-- D1. Regularizaciones hechas por un traslado, clasificadas.
-- Qué buscar:
--  - 0 filas: el problema nunca se produjo.
--  - clasificacion = 'DUPLICADO PROBABLE': ya existían movimientos de ese
--    lote (o del stock sin lote del producto) antes de la regularización,
--    así que la cantidad insertada es stock que se contó dos veces.
--  - 'LEGITIMA (dato legado)': primera vez que ese lote / stock sin lote
--    entraba al Kardex; es el uso previsto.
--  - 'REVISAR (sin lote en producto con lotes)': regularización sin lote
--    en un producto que ya tenía lotes con movimientos; stock_base incluía
--    el stock de esos lotes, así que la cantidad pudo ser excesiva.
-- -----------------------------------------------------------------
WITH regularizaciones AS (
  SELECT e.id, e.producto_id, e.lote_id, e.cantidad, e.created_at, e.usuario_id
  FROM movimientos_inventario e
  WHERE e.tipo_movimiento = 'ENTRADA_COMPRA'
    AND e.referencia_id IS NULL
    AND e.traslado_id IS NULL
    AND e.ubicacion_id = '11111111-1111-1111-1111-111111111111'
    AND EXISTS (
      SELECT 1 FROM movimientos_inventario s
      WHERE s.tipo_movimiento = 'TRASLADO_SALIDA'
        AND s.producto_id = e.producto_id
        AND s.lote_id IS NOT DISTINCT FROM e.lote_id
        AND s.ubicacion_id = e.ubicacion_id
        AND s.created_at = e.created_at
    )
)
SELECT
  r.created_at,
  pr.nombre AS producto,
  COALESCE(l.numero_lote, '(sin lote)') AS lote,
  r.cantidad AS cantidad_regularizada,
  r.usuario_id,
  CASE
    WHEN EXISTS (
      SELECT 1 FROM movimientos_inventario m
      WHERE m.producto_id = r.producto_id
        AND m.lote_id IS NOT DISTINCT FROM r.lote_id
        AND m.created_at < r.created_at
    ) THEN 'DUPLICADO PROBABLE'
    WHEN r.lote_id IS NULL AND EXISTS (
      SELECT 1 FROM movimientos_inventario m
      WHERE m.producto_id = r.producto_id
        AND m.lote_id IS NOT NULL
        AND m.created_at < r.created_at
    ) THEN 'REVISAR (sin lote en producto con lotes)'
    ELSE 'LEGITIMA (dato legado)'
  END AS clasificacion,
  r.id AS movimiento_id
FROM regularizaciones r
JOIN productos pr ON pr.id = r.producto_id
LEFT JOIN lotes l ON l.id = r.lote_id
ORDER BY r.created_at;

-- -----------------------------------------------------------------
-- D2. Impacto por producto: stock por ubicación vs. stock global.
-- Qué buscar:
--  - diferencia_vista_vs_stock_base > 0: el sistema "ve" en las ubicaciones
--    más unidades de las que registra stock_base (síntoma típico del
--    duplicado). Compare con D1 por producto.
--  - diferencia < 0: stock registrado que aún no entró al Kardex por
--    ubicación (dato legado, ver D5) o salidas no reflejadas; no es
--    duplicado, pero conviene revisarlo.
-- -----------------------------------------------------------------
WITH por_ubicacion AS (
  SELECT producto_id,
         SUM(stock_actual) FILTER (WHERE ubicacion_id = '11111111-1111-1111-1111-111111111111') AS bodega,
         SUM(stock_actual) FILTER (WHERE ubicacion_id = '22222222-2222-2222-2222-222222222222') AS area_venta,
         SUM(stock_actual) AS total_vista
  FROM v_stock_lotes_ubicacion
  GROUP BY producto_id
),
en_lotes AS (
  SELECT producto_id, SUM(stock_actual) AS total_lotes
  FROM lotes GROUP BY producto_id
)
SELECT
  pr.nombre AS producto,
  pr.unidad_base,
  COALESCE(u.bodega, 0) AS bodega,
  COALESCE(u.area_venta, 0) AS area_venta,
  COALESCE(u.total_vista, 0) AS total_por_ubicaciones,
  pr.stock_base,
  COALESCE(el.total_lotes, 0) AS total_en_tabla_lotes,
  COALESCE(u.total_vista, 0) - pr.stock_base AS diferencia_vista_vs_stock_base
FROM productos pr
LEFT JOIN por_ubicacion u ON u.producto_id = pr.id
LEFT JOIN en_lotes el ON el.producto_id = pr.id
WHERE COALESCE(u.total_vista, 0) <> pr.stock_base
ORDER BY diferencia_vista_vs_stock_base DESC;

-- -----------------------------------------------------------------
-- D3. Saldos negativos (cualquier causa).
-- Qué buscar: cualquier fila. Un negativo indica que se vendió o movió
-- más de lo registrado; en productos de D1 puede ser consecuencia de
-- haber vendido stock duplicado.
-- -----------------------------------------------------------------
SELECT 'por ubicación (vista)' AS origen, pr.nombre AS producto,
       COALESCE(v.numero_lote, '(sin lote)') AS lote, v.ubicacion_nombre AS ubicacion, v.stock_actual AS saldo
FROM v_stock_lotes_ubicacion v JOIN productos pr ON pr.id = v.producto_id
WHERE v.stock_actual < 0
UNION ALL
SELECT 'lotes.stock_actual', pr.nombre, l.numero_lote, '(global)', l.stock_actual
FROM lotes l JOIN productos pr ON pr.id = l.producto_id
WHERE l.stock_actual < 0
UNION ALL
SELECT 'productos.stock_base', pr.nombre, '-', '(global)', pr.stock_base
FROM productos pr
WHERE pr.stock_base < 0
ORDER BY 1, 2;

-- -----------------------------------------------------------------
-- D4. Ventas posteriores a un DUPLICADO PROBABLE del mismo producto/lote.
-- Qué buscar: cantidad_vendida_despues > 0 sugiere que pudo venderse
-- stock que no existía; sirve para dimensionar el faltante físico.
-- -----------------------------------------------------------------
WITH duplicados AS (
  SELECT e.producto_id, e.lote_id, MIN(e.created_at) AS desde, SUM(e.cantidad) AS cantidad_duplicada
  FROM movimientos_inventario e
  WHERE e.tipo_movimiento = 'ENTRADA_COMPRA' AND e.referencia_id IS NULL AND e.traslado_id IS NULL
    AND e.ubicacion_id = '11111111-1111-1111-1111-111111111111'
    AND EXISTS (SELECT 1 FROM movimientos_inventario s
                WHERE s.tipo_movimiento = 'TRASLADO_SALIDA' AND s.producto_id = e.producto_id
                  AND s.lote_id IS NOT DISTINCT FROM e.lote_id AND s.ubicacion_id = e.ubicacion_id
                  AND s.created_at = e.created_at)
    AND EXISTS (SELECT 1 FROM movimientos_inventario m
                WHERE m.producto_id = e.producto_id AND m.lote_id IS NOT DISTINCT FROM e.lote_id
                  AND m.created_at < e.created_at)
  GROUP BY e.producto_id, e.lote_id
)
SELECT pr.nombre AS producto, COALESCE(l.numero_lote, '(sin lote)') AS lote,
       d.desde AS primer_duplicado, d.cantidad_duplicada,
       COALESCE(SUM(v.cantidad), 0) AS cantidad_vendida_despues
FROM duplicados d
JOIN productos pr ON pr.id = d.producto_id
LEFT JOIN lotes l ON l.id = d.lote_id
LEFT JOIN movimientos_inventario v
  ON v.producto_id = d.producto_id AND v.lote_id IS NOT DISTINCT FROM d.lote_id
 AND v.tipo_movimiento = 'SALIDA_VENTA' AND v.created_at > d.desde
GROUP BY pr.nombre, l.numero_lote, d.desde, d.cantidad_duplicada
ORDER BY d.desde;

-- -----------------------------------------------------------------
-- D5. Datos legados que TODAVÍA necesitarían la regularización legítima.
-- Qué buscar:
--  - D5a: lotes con stock en la tabla lotes y SIN ningún movimiento.
--  - D5b: productos con stock sin lote (stock_base − Σ lotes) y SIN
--    ningún movimiento sin lote.
--  Si ambas devuelven 0 filas, ya no queda dato legado por regularizar;
--  si hay filas, la corrección debe conservar la regularización para ellas.
-- -----------------------------------------------------------------
SELECT pr.nombre AS producto, l.numero_lote, l.stock_actual, l.fecha_vencimiento
FROM lotes l
JOIN productos pr ON pr.id = l.producto_id
WHERE l.stock_actual > 0
  AND NOT EXISTS (SELECT 1 FROM movimientos_inventario m WHERE m.lote_id = l.id)
ORDER BY pr.nombre, l.numero_lote;

SELECT pr.nombre AS producto, pr.stock_base,
       COALESCE((SELECT SUM(l.stock_actual) FROM lotes l WHERE l.producto_id = pr.id), 0) AS en_lotes,
       pr.stock_base - COALESCE((SELECT SUM(l.stock_actual) FROM lotes l WHERE l.producto_id = pr.id), 0) AS sin_lote_legado
FROM productos pr
WHERE pr.stock_base - COALESCE((SELECT SUM(l.stock_actual) FROM lotes l WHERE l.producto_id = pr.id), 0) > 0
  AND NOT EXISTS (SELECT 1 FROM movimientos_inventario m WHERE m.producto_id = pr.id AND m.lote_id IS NULL)
ORDER BY pr.nombre;

-- -----------------------------------------------------------------
-- D6. Exposición actual (mientras rija la versión 25/36 del traslado):
-- qué traslados desde Bodega crearían stock fantasma HOY, con lote y
-- sin lote. Replica la condición de la función vigente: con saldo 0 en
-- Bodega, regulariza lotes.stock_actual (con lote) o productos.stock_base
-- entero (sin lote), y descarta solo el caso legítimo (dato legado puro).
--
-- Columnas:
--  - tipo: 'LOTE' o 'SIN LOTE'.
--  - cantidad_que_insertaria: lo que la función vigente registraría como
--    ENTRADA_COMPRA al trasladar.
--  - cantidad_fantasma: la parte de esa cantidad que no existe (todo si ya
--    hay historial; Σ lotes si stock_base incluye stock que está en lotes).
-- Qué buscar: cualquier fila = riesgo vigente hasta aplicar la migración
-- 37. Con la 37 aplicada, estos traslados se rechazan por stock
-- insuficiente o se regularizan solo por la cantidad legítima.
-- Alcance desde la pantalla de Traslado (inventario.js → cargarLotesOrigen):
--  - 'LOTE': alcanzable, la pantalla ofrece lotes con lotes.stock_actual > 0.
--  - 'SIN LOTE' con historial: alcanzable cuando el producto no tiene lotes
--    con stock (la pantalla ofrece "LOTE-GENERAL" desde stock_base).
--  - 'SIN LOTE' por stock en lotes: la pantalla no lo ofrece mientras haya
--    lotes con stock, pero la RPC lo acepta si se la llama sin lote.
-- -----------------------------------------------------------------
WITH saldo_bodega_lote AS (
  SELECT lote_id, SUM(stock_actual) AS saldo
  FROM v_stock_lotes_ubicacion
  WHERE ubicacion_id = '11111111-1111-1111-1111-111111111111' AND lote_id IS NOT NULL
  GROUP BY lote_id
),
saldo_bodega_sin_lote AS (
  SELECT producto_id, SUM(stock_actual) AS saldo
  FROM v_stock_lotes_ubicacion
  WHERE ubicacion_id = '11111111-1111-1111-1111-111111111111' AND lote_id IS NULL
  GROUP BY producto_id
),
total_lotes AS (
  SELECT producto_id, SUM(stock_actual) AS en_lotes
  FROM lotes GROUP BY producto_id
)
-- Con lote: lote con historial, saldo 0 en Bodega y stock en la tabla lotes.
SELECT
  'LOTE' AS tipo,
  pr.nombre AS producto,
  l.numero_lote AS lote,
  COALESCE(sb.saldo, 0) AS saldo_bodega,
  l.stock_actual AS cantidad_que_insertaria,
  l.stock_actual AS cantidad_fantasma,
  'Lote con historial y saldo 0 en Bodega: repetir el traslado duplicaría lotes.stock_actual' AS motivo
FROM lotes l
JOIN productos pr ON pr.id = l.producto_id
LEFT JOIN saldo_bodega_lote sb ON sb.lote_id = l.id
WHERE l.stock_actual > 0
  AND COALESCE(sb.saldo, 0) = 0
  AND EXISTS (SELECT 1 FROM movimientos_inventario m WHERE m.lote_id = l.id)

UNION ALL

-- Sin lote: saldo sin lote 0 en Bodega y stock_base > 0, salvo el dato
-- legado puro (sin historial sin lote y sin stock en lotes).
SELECT
  'SIN LOTE',
  pr.nombre,
  '(sin lote)',
  COALESCE(ss.saldo, 0),
  pr.stock_base,
  CASE
    WHEN EXISTS (SELECT 1 FROM movimientos_inventario m WHERE m.producto_id = pr.id AND m.lote_id IS NULL)
      THEN pr.stock_base
    ELSE LEAST(pr.stock_base, COALESCE(tl.en_lotes, 0))
  END,
  CASE
    WHEN EXISTS (SELECT 1 FROM movimientos_inventario m WHERE m.producto_id = pr.id AND m.lote_id IS NULL)
      THEN 'Stock sin lote con historial y saldo 0 en Bodega: un traslado sin lote duplicaría stock_base'
    ELSE 'Sin historial sin lote, pero stock_base incluye stock en lotes: un traslado sin lote regularizaría de más'
  END
FROM productos pr
LEFT JOIN saldo_bodega_sin_lote ss ON ss.producto_id = pr.id
LEFT JOIN total_lotes tl ON tl.producto_id = pr.id
WHERE pr.stock_base > 0
  AND COALESCE(ss.saldo, 0) = 0
  AND (
    EXISTS (SELECT 1 FROM movimientos_inventario m WHERE m.producto_id = pr.id AND m.lote_id IS NULL)
    OR COALESCE(tl.en_lotes, 0) > 0
  )
ORDER BY 1, 2, 3;

ROLLBACK;
