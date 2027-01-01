-- =================================================================
-- 36. SEGURIDAD: IDENTIDAD DESDE LA SESIÓN EN LAS RPC DE INVENTARIO
--     (crear_producto_completo, realizar_traslado_inventario,
--      registrar_entrada_compra)
-- =================================================================
-- DIAGNÓSTICO (revisión de solo lectura del repo, ver
-- tests/seguridad-rpc-inventario.test.js para la demostración):
--
-- Las tres funciones son SECURITY DEFINER (se saltan RLS) y la migración
-- 33 les dio GRANT EXECUTE TO authenticated, así que cualquier usuario
-- con sesión — incluido un vendedor — puede llamarlas con supabase.rpc():
--
-- 1) crear_producto_completo (23) validaba es_admin(p_usuario_id): un
--    parámetro que manda el navegador. Un vendedor podía pasar el uuid de
--    un admin (visible en movimientos_inventario.usuario_id, cuya política
--    de SELECT es USING (true)) y crear productos con stock inventado.
--    Mismo fallo que la migración 33 corrigió en registrar_ajuste_inventario.
-- 2) realizar_traslado_inventario (25) no validaba rol en absoluto y
--    guardaba p_usuario_id como autor. Tampoco fijaba search_path.
-- 3) registrar_entrada_compra no validaba rol en absoluto, guardaba
--    p_usuario_id como autor, no fijaba search_path y aceptaba cantidades
--    negativas (una "compra" negativa reducía stock y lotes) y costos
--    negativos (que sobrescribían productos_costos).
--
-- PROVENIENCIA DE LOS CUERPOS (comparados con pg_get_functiondef de
-- producción antes de escribir esta migración):
-- - crear_producto_completo: producción coincide con la migración 23.
-- - registrar_entrada_compra: producción NO coincide con la migración 07
--   del repo. Producción inserta detalle_compras.numero_lote /
--   fecha_vencimiento, actualiza el costo con ON CONFLICT ... actualizado_en
--   y guarda observaciones en el Kardex. Esta migración parte de la
--   definición REAL de producción y conserva sus columnas, su ON CONFLICT,
--   sus observaciones y el orden de sus operaciones.
--   AVISO: el esquema local del repo (07) aún no tiene
--   detalle_compras.numero_lote / fecha_vencimiento; ese desfase se alineará
--   de forma explícita en un cambio aparte, una vez revisado el esquema real.
--   Hasta entonces la ruta exitosa de compra no puede probarse en local.
-- - realizar_traslado_inventario: pendiente de comparar con producción (D0a).
--
-- CORRECCIÓN (mínima, sin cambiar firmas para no romper el frontend):
-- - El usuario SIEMPRE sale de la sesión: v_usuario_id := auth.uid().
--   p_usuario_id se conserva en la firma solo por compatibilidad y se ignora.
-- - Las tres exigen administrador (roles de la app: compras, traslados y
--   alta de productos son operaciones de admin).
-- - SET search_path = public en las tres.
-- - registrar_entrada_compra rechaza, ANTES de escribir nada: lista de
--   artículos vacía o no-arreglo, cantidad nula o <= 0, costo nulo o < 0.
--
-- FUERA DE ESTA MIGRACIÓN (cambios separados, a propósito):
-- - El recálculo de subtotal/total de compras en el servidor.
-- - La "regularización" del traslado que puede duplicar stock (stock
--   fantasma): el cuerpo del traslado se conserva IDÉNTICO al de la
--   migración 25 salvo identidad/autor/search_path.
--
-- Firmas, defaults y tipos de retorno sin cambios → CREATE OR REPLACE
-- reemplaza en el mismo objeto y conserva sus GRANT; se reafirman abajo.
-- =================================================================

-- -----------------------------------------------------------------
-- 1. crear_producto_completo
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION crear_producto_completo(
  p_nombre TEXT,
  p_unidad_base TEXT,
  p_usuario_id UUID, -- Ignorado: se usa auth.uid(). Se conserva por compatibilidad de firma.
  p_codigo_barras TEXT DEFAULT NULL,
  p_categoria TEXT DEFAULT NULL,
  p_stock_base DECIMAL(12,3) DEFAULT 0,
  p_precio_costo DECIMAL(12,2) DEFAULT 0,
  p_precio_venta DECIMAL(12,2) DEFAULT 0,
  p_imagen_url TEXT DEFAULT NULL,
  p_es_afecto_iva BOOLEAN DEFAULT true,
  p_numero_lote TEXT DEFAULT NULL,
  p_fecha_vencimiento DATE DEFAULT NULL,
  p_nombre_presentacion TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_usuario_id UUID := auth.uid();
  v_producto_id UUID;
  v_lote_id UUID := NULL;
  v_nombre_presentacion TEXT;
  UUID_BODEGA_CENTRAL CONSTANT UUID := '11111111-1111-1111-1111-111111111111';
BEGIN
  IF v_usuario_id IS NULL OR NOT es_admin(v_usuario_id) THEN
    RAISE EXCEPTION 'Solo un administrador puede registrar productos.';
  END IF;

  IF p_nombre IS NULL OR trim(p_nombre) = '' THEN
    RAISE EXCEPTION 'El nombre del producto es obligatorio.';
  END IF;

  IF p_unidad_base IS NULL OR trim(p_unidad_base) = '' THEN
    RAISE EXCEPTION 'La unidad base del producto es obligatoria.';
  END IF;

  IF p_stock_base < 0 THEN
    RAISE EXCEPTION 'El stock inicial no puede ser negativo.';
  END IF;

  IF p_precio_costo < 0 OR p_precio_venta < 0 THEN
    RAISE EXCEPTION 'El costo y el precio de venta no pueden ser negativos.';
  END IF;

  INSERT INTO productos (
    nombre, codigo_barras, categoria, unidad_base, stock_base, imagen_url, es_afecto_iva
  ) VALUES (
    trim(p_nombre), p_codigo_barras, p_categoria, trim(p_unidad_base), p_stock_base, p_imagen_url, p_es_afecto_iva
  )
  RETURNING id INTO v_producto_id;

  INSERT INTO productos_costos (producto_id, precio_costo)
  VALUES (v_producto_id, p_precio_costo);

  IF p_numero_lote IS NOT NULL AND trim(p_numero_lote) <> ''
     AND p_fecha_vencimiento IS NOT NULL AND p_stock_base > 0 THEN
    INSERT INTO lotes (producto_id, numero_lote, fecha_vencimiento, stock_inicial, stock_actual)
    VALUES (v_producto_id, trim(p_numero_lote), p_fecha_vencimiento, p_stock_base, p_stock_base)
    RETURNING id INTO v_lote_id;
  END IF;

  IF p_stock_base > 0 THEN
    INSERT INTO movimientos_inventario (
      producto_id, lote_id, ubicacion_id, tipo_movimiento, cantidad, usuario_id
    ) VALUES (
      v_producto_id, v_lote_id, UUID_BODEGA_CENTRAL, 'ENTRADA_COMPRA', p_stock_base, v_usuario_id
    );
  END IF;

  v_nombre_presentacion := COALESCE(
    NULLIF(trim(p_nombre_presentacion), ''),
    initcap(trim(p_unidad_base)),
    'Unidad'
  );

  INSERT INTO presentaciones (producto_id, nombre_presentacion, factor_conversion, precio_venta)
  VALUES (v_producto_id, v_nombre_presentacion, 1, p_precio_venta);

  RETURN v_producto_id;
END;
$$;

-- -----------------------------------------------------------------
-- 2. realizar_traslado_inventario
--    Cuerpo idéntico a la migración 25 salvo: auth.uid() + admin,
--    autor en TODOS los movimientos (incluida la regularización) y
--    search_path. La regularización se corrige en una migración aparte.
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION realizar_traslado_inventario(
  p_producto_id UUID,
  p_lote_id UUID,
  p_ubicacion_origen_id UUID,
  p_ubicacion_destino_id UUID,
  p_cantidad_base DECIMAL(12,3),
  p_usuario_id UUID DEFAULT NULL -- Ignorado: se usa auth.uid(). Se conserva por compatibilidad de firma.
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_usuario_id UUID := auth.uid();
  v_traslado_id UUID := uuid_generate_v4();
  v_stock_origen DECIMAL(12,3);
  v_movimientos_registrados INT;
BEGIN
  IF v_usuario_id IS NULL OR NOT es_admin(v_usuario_id) THEN
    RAISE EXCEPTION 'Solo un administrador puede realizar traslados de inventario.';
  END IF;

  IF p_ubicacion_origen_id IS NULL OR p_ubicacion_destino_id IS NULL THEN
    RAISE EXCEPTION 'Debe indicar ubicación de origen y destino.';
  END IF;

  IF p_ubicacion_origen_id = p_ubicacion_destino_id THEN
    RAISE EXCEPTION 'La ubicación de origen y destino deben ser distintas.';
  END IF;

  IF p_cantidad_base IS NULL OR p_cantidad_base <= 0 THEN
    RAISE EXCEPTION 'La cantidad a trasladar debe ser mayor a 0.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM ubicaciones WHERE id = p_ubicacion_origen_id AND activo = true) THEN
    RAISE EXCEPTION 'Ubicación de origen inválida o inactiva.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM ubicaciones WHERE id = p_ubicacion_destino_id AND activo = true) THEN
    RAISE EXCEPTION 'Ubicación de destino inválida o inactiva.';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(p_producto_id::text || '|' || p_ubicacion_origen_id::text, 0)
  );

  IF p_lote_id IS NOT NULL THEN
    SELECT COALESCE(SUM(
      CASE
        WHEN tipo_movimiento IN ('ENTRADA_COMPRA', 'TRASLADO_ENTRADA', 'AJUSTE_POSITIVO', 'AJUSTE_ENTRADA') THEN cantidad
        WHEN tipo_movimiento IN ('SALIDA_VENTA', 'TRASLADO_SALIDA', 'AJUSTE_NEGATIVO', 'AJUSTE_SALIDA', 'MERMA_VENCIDO') THEN -cantidad
        ELSE 0
      END
    ), 0) INTO v_stock_origen
    FROM movimientos_inventario
    WHERE lote_id = p_lote_id AND ubicacion_id = p_ubicacion_origen_id;

    IF v_stock_origen = 0 AND p_ubicacion_origen_id = '11111111-1111-1111-1111-111111111111'::uuid THEN
      SELECT COALESCE(stock_actual, 0) INTO v_stock_origen
      FROM lotes
      WHERE id = p_lote_id;

      IF v_stock_origen > 0 THEN
        INSERT INTO movimientos_inventario (
          producto_id, lote_id, ubicacion_id, tipo_movimiento, cantidad, usuario_id
        ) VALUES (
          p_producto_id, p_lote_id, p_ubicacion_origen_id, 'ENTRADA_COMPRA', v_stock_origen, v_usuario_id
        );
      END IF;
    END IF;
  ELSE
    SELECT COALESCE(SUM(
      CASE
        WHEN tipo_movimiento IN ('ENTRADA_COMPRA', 'TRASLADO_ENTRADA', 'AJUSTE_POSITIVO', 'AJUSTE_ENTRADA') THEN cantidad
        WHEN tipo_movimiento IN ('SALIDA_VENTA', 'TRASLADO_SALIDA', 'AJUSTE_NEGATIVO', 'AJUSTE_SALIDA', 'MERMA_VENCIDO') THEN -cantidad
        ELSE 0
      END
    ), 0) INTO v_stock_origen
    FROM movimientos_inventario
    WHERE producto_id = p_producto_id AND lote_id IS NULL AND ubicacion_id = p_ubicacion_origen_id;

    IF v_stock_origen = 0 AND p_ubicacion_origen_id = '11111111-1111-1111-1111-111111111111'::uuid THEN
      SELECT COALESCE(stock_base, 0) INTO v_stock_origen
      FROM productos
      WHERE id = p_producto_id;

      IF v_stock_origen > 0 THEN
        INSERT INTO movimientos_inventario (
          producto_id, lote_id, ubicacion_id, tipo_movimiento, cantidad, usuario_id
        ) VALUES (
          p_producto_id, NULL, p_ubicacion_origen_id, 'ENTRADA_COMPRA', v_stock_origen, v_usuario_id
        );
      END IF;
    END IF;
  END IF;

  IF v_stock_origen < p_cantidad_base THEN
    RAISE EXCEPTION 'Stock insuficiente en la ubicación de origen. Disponible: %, Solicitado: %', v_stock_origen, p_cantidad_base;
  END IF;

  INSERT INTO movimientos_inventario (
    producto_id, lote_id, ubicacion_id, tipo_movimiento, cantidad, referencia_id, traslado_id, usuario_id
  ) VALUES (
    p_producto_id, p_lote_id, p_ubicacion_origen_id, 'TRASLADO_SALIDA', p_cantidad_base, NULL, v_traslado_id, v_usuario_id
  );

  INSERT INTO movimientos_inventario (
    producto_id, lote_id, ubicacion_id, tipo_movimiento, cantidad, referencia_id, traslado_id, usuario_id
  ) VALUES (
    p_producto_id, p_lote_id, p_ubicacion_destino_id, 'TRASLADO_ENTRADA', p_cantidad_base, NULL, v_traslado_id, v_usuario_id
  );

  SELECT COUNT(*) INTO v_movimientos_registrados
  FROM movimientos_inventario
  WHERE traslado_id = v_traslado_id;

  IF v_movimientos_registrados <> 2 THEN
    RAISE EXCEPTION 'Fallo de integridad al registrar el traslado (% de 2 movimientos). Operación abortada.', v_movimientos_registrados;
  END IF;

  RETURN v_traslado_id;
END;
$$;

-- -----------------------------------------------------------------
-- 3. registrar_entrada_compra
--    Cuerpo = definición REAL de producción (pg_get_functiondef), con
--    sus columnas de detalle, su ON CONFLICT ... actualizado_en, sus
--    observaciones del Kardex y el mismo orden de operaciones.
--    Se agrega únicamente:
--      a) identidad desde auth.uid() + validación de administrador;
--      b) validación previa de los artículos (lista no vacía, cantidad
--         > 0, costo >= 0), antes de escribir nada;
--      c) autor desde la sesión en compras y movimientos;
--      d) SET search_path = public.
--    subtotal/total se siguen guardando como llegan (su recálculo es un
--    cambio separado).
-- -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION registrar_entrada_compra(
  p_proveedor_id UUID,
  p_no_comprobante TEXT,
  p_total DECIMAL,
  p_usuario_id UUID, -- Ignorado: se usa auth.uid(). Se conserva por compatibilidad de firma.
  p_items JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_usuario_id UUID := auth.uid();
  v_compra_id UUID;
  item JSONB;
  v_lote_id UUID;
  v_posicion INT := 0;
  v_cantidad DECIMAL;
  v_precio_costo DECIMAL;
BEGIN
  -- a) Identidad y rol (agregado)
  IF v_usuario_id IS NULL OR NOT es_admin(v_usuario_id) THEN
    RAISE EXCEPTION 'Solo un administrador puede registrar compras.';
  END IF;

  -- b) Validar TODOS los artículos antes de escribir nada (agregado)
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'La compra debe incluir al menos un artículo.';
  END IF;

  FOR item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_posicion := v_posicion + 1;
    v_cantidad := (item->>'cantidad')::DECIMAL;
    v_precio_costo := (item->>'precio_costo_unitario')::DECIMAL;

    IF v_cantidad IS NULL OR v_cantidad <= 0 THEN
      RAISE EXCEPTION 'Artículo %: la cantidad debe ser mayor a 0.', v_posicion;
    END IF;

    IF v_precio_costo IS NULL OR v_precio_costo < 0 THEN
      RAISE EXCEPTION 'Artículo %: el costo unitario es obligatorio y no puede ser negativo.', v_posicion;
    END IF;
  END LOOP;

  -- ===== Desde aquí: cuerpo de producción (autor = sesión) =====

  -- 1. Insertar cabecera de compra
  INSERT INTO compras (proveedor_id, no_comprobante, total, usuario_id)
  VALUES (p_proveedor_id, p_no_comprobante, p_total, v_usuario_id)
  RETURNING id INTO v_compra_id;

  -- 2. Procesar cada item del array JSON
  FOR item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    -- Insertar detalle de compra
    INSERT INTO detalle_compras (
      compra_id, producto_id, numero_lote, fecha_vencimiento, cantidad, precio_costo_unitario, subtotal
    ) VALUES (
      v_compra_id,
      (item->>'producto_id')::UUID,
      item->>'numero_lote',
      (item->>'fecha_vencimiento')::DATE,
      (item->>'cantidad')::DECIMAL,
      (item->>'precio_costo_unitario')::DECIMAL,
      (item->>'subtotal')::DECIMAL
    );

    -- Buscar o crear el lote correspondiente
    SELECT id INTO v_lote_id
    FROM lotes
    WHERE producto_id = (item->>'producto_id')::UUID
      AND numero_lote = item->>'numero_lote';

    IF v_lote_id IS NULL THEN
      INSERT INTO lotes (producto_id, numero_lote, fecha_vencimiento, stock_actual)
      VALUES (
        (item->>'producto_id')::UUID,
        item->>'numero_lote',
        (item->>'fecha_vencimiento')::DATE,
        (item->>'cantidad')::DECIMAL
      ) RETURNING id INTO v_lote_id;
    ELSE
      UPDATE lotes
      SET stock_actual = stock_actual + (item->>'cantidad')::DECIMAL
      WHERE id = v_lote_id;
    END IF;

    -- Registrar movimiento en Kardex
    INSERT INTO movimientos_inventario (
      producto_id, lote_id, tipo_movimiento, cantidad, referencia_id, usuario_id, observaciones
    ) VALUES (
      (item->>'producto_id')::UUID,
      v_lote_id,
      'ENTRADA_COMPRA',
      (item->>'cantidad')::DECIMAL,
      v_compra_id,
      v_usuario_id,
      'Entrada por compra comprobante: ' || COALESCE(p_no_comprobante, 'S/N')
    );

    -- Sincronizar cache de stock base en productos
    UPDATE productos
    SET stock_base = stock_base + (item->>'cantidad')::DECIMAL
    WHERE id = (item->>'producto_id')::UUID;

    -- Actualizar el precio de costo en la tabla secreta
    INSERT INTO productos_costos (producto_id, precio_costo)
    VALUES ((item->>'producto_id')::UUID, (item->>'precio_costo_unitario')::DECIMAL)
    ON CONFLICT (producto_id)
    DO UPDATE SET precio_costo = EXCLUDED.precio_costo, actualizado_en = NOW();

  END LOOP;

  RETURN v_compra_id;
END;
$$;

-- -----------------------------------------------------------------
-- 4. Reafirmar permisos: sin sesión (anon/PUBLIC) no se ejecuta; la
--    autorización real (solo admin) vive dentro de cada función.
-- -----------------------------------------------------------------
DO $$
DECLARE
  f RECORD;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS firma
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'crear_producto_completo',
        'realizar_traslado_inventario',
        'registrar_entrada_compra'
      )
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f.firma);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.firma);
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
