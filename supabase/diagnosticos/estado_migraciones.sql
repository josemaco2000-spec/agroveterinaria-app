-- =================================================================
-- DIAGNÓSTICO (SOLO LECTURA): qué migraciones 28-40 tiene esta base
-- =================================================================
-- NO ES UNA MIGRACIÓN: un solo SELECT, no modifica nada. Pegar completo
-- en el editor SQL de Supabase y ejecutar. Aplicar las que digan FALTA en
-- orden de número, una por una, y volver a ejecutar esta consulta.
-- (30 y 31 no aparecen a propósito: la 31 BORRA datos, no ejecutarla.)
-- =================================================================
WITH f AS (
  SELECT p.proname, pg_get_functiondef(p.oid) AS def, p.pronargs
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('registrar_venta_pos', 'registrar_ajuste_inventario', 'crear_producto_completo', 'realizar_traslado_inventario')
), c AS (
  SELECT table_name || '.' || column_name AS col
  FROM information_schema.columns WHERE table_schema = 'public'
), r (migracion, nombre, aplicada) AS (
  VALUES
    (28, 'idempotencia_ventas_ajustes', EXISTS (SELECT 1 FROM c WHERE col = 'ventas.local_id')),
    (29, 'conciliacion_ajustes_offline', to_regclass('public.movimientos_offline_fallidos') IS NOT NULL),
    (32, 'fix_ambiguedad_overloads', (SELECT count(*) FROM f WHERE proname = 'registrar_venta_pos') = 1
                                 AND (SELECT count(*) FROM f WHERE proname = 'registrar_ajuste_inventario') = 1),
    (33, 'seguridad_rpc_venta_ajuste_y_vendedor', EXISTS (SELECT 1 FROM c WHERE col = 'ventas.usuario_id')
                                 AND EXISTS (SELECT 1 FROM f WHERE proname = 'registrar_ajuste_inventario' AND def LIKE '%auth.uid()%')),
    (34, 'auditoria_operaciones_offline', (SELECT count(*) FROM c WHERE col IN ('ventas.device_id', 'movimientos_inventario.device_id', 'cierres_caja.local_id', 'ventas_offline_fallidas.device_id')) = 4),
    (35, 'ventas_offline_conflictos_stock', to_regclass('public.conflictos_inventario') IS NOT NULL
                                 AND EXISTS (SELECT 1 FROM f WHERE proname = 'registrar_venta_pos' AND pronargs = 11)),
    (36, 'seguridad_rpc_inventario_auth_uid', EXISTS (SELECT 1 FROM f WHERE proname = 'crear_producto_completo' AND def LIKE '%auth.uid()%')),
    (37, 'fix_traslado_stock_fantasma', EXISTS (SELECT 1 FROM f WHERE proname = 'realizar_traslado_inventario' AND def LIKE '%no pertenece a este producto%')),
    (38, 'descuento_por_precio_exacto', EXISTS (SELECT 1 FROM f WHERE proname = 'registrar_venta_pos' AND def ~* 'v_descuento DECIMAL\(13,10\)')),
    (39, 'completar_nit_cliente', to_regprocedure('public.completar_nit_cliente(uuid, text)') IS NOT NULL),
    (40, 'edicion_con_pin_y_motivo', to_regprocedure('public.editar_compra(uuid, jsonb, text, text)') IS NOT NULL
                                 AND EXISTS (SELECT 1 FROM c WHERE col = 'productos.activo'))
)
SELECT migracion, nombre, CASE WHEN aplicada THEN 'OK' ELSE 'FALTA' END AS estado
FROM r ORDER BY migracion;
