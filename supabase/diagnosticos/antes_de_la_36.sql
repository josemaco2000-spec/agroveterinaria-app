-- =================================================================
-- DIAGNÓSTICO (SOLO LECTURA): ¿se pueden aplicar la 36 y la 37?
-- =================================================================
-- NO ES UNA MIGRACIÓN: un solo SELECT, no modifica nada. Ejecutarlo ANTES
-- de la 36. Esas migraciones reemplazan funciones de productos, compras y
-- traslados; esto confirma que la base real es la que ellas esperan.
--   Todo OK  -> aplicar la 36 y luego la 37.
--   REVISAR  -> no aplicarlas todavía; la columna "detalle" trae lo que
--               hay que comparar (y sirve de respaldo de la función).
-- Si la 36 ya está aplicada, las funciones saldrán REVISAR: es normal.
-- =================================================================
WITH columnas (tabla, columna) AS (
  VALUES ('detalle_compras', 'numero_lote'), ('detalle_compras', 'fecha_vencimiento'),
         ('productos_costos', 'actualizado_en'), ('movimientos_inventario', 'observaciones')
), esperadas (funcion, huella) AS (
  -- Huella del cuerpo de la función en el repositorio, sin espacios.
  VALUES ('crear_producto_completo', '7b097aa9a0d48f5d4d8801335ab901dc'),
         ('realizar_traslado_inventario', '975c789b081916365cdfc52475c02b06')
), funciones AS (
  SELECT e.funcion, count(p.oid) AS cuantas,
         COALESCE(bool_and(md5(regexp_replace(p.prosrc, '\s+', '', 'g')) = e.huella), false) AS igual,
         string_agg(pg_get_functiondef(p.oid), E'\n\n') AS def
  FROM esperadas e
  LEFT JOIN pg_proc p ON p.proname = e.funcion AND p.pronamespace = 'public'::regnamespace
  GROUP BY e.funcion
)
SELECT 'Columna ' || c.tabla || '.' || c.columna AS revision,
       CASE WHEN i.column_name IS NULL THEN 'REVISAR' ELSE 'OK' END AS resultado,
       COALESCE(i.data_type, 'no existe') AS detalle
FROM columnas c
LEFT JOIN information_schema.columns i
  ON i.table_schema = 'public' AND i.table_name = c.tabla AND i.column_name = c.columna
UNION ALL
SELECT 'Función ' || funcion,
       CASE WHEN cuantas = 1 AND igual THEN 'OK' ELSE 'REVISAR' END,
       CASE WHEN cuantas = 1 AND igual THEN 'igual al repositorio' ELSE COALESCE(def, 'no existe') END
FROM funciones
UNION ALL
SELECT 'Función registrar_entrada_compra (una sola)',
       CASE WHEN count(*) = 1 THEN 'OK' ELSE 'REVISAR' END,
       string_agg(pg_get_functiondef(oid), E'\n\n')
FROM pg_proc WHERE proname = 'registrar_entrada_compra' AND pronamespace = 'public'::regnamespace;
