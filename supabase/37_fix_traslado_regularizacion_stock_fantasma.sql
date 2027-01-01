-- =================================================================
-- 37. INTEGRIDAD: EL TRASLADO YA NO CREA STOCK AL "REGULARIZAR"
-- =================================================================
-- DIAGNÓSTICO (reproducido con las migraciones reales en PGlite, ver
-- tests/integridad-traslado-stock-fantasma.test.js):
--
-- realizar_traslado_inventario (25, y 36 con el mismo cuerpo) tiene una
-- "regularización" pensada para datos anteriores al Kardex por ubicación:
-- si el saldo en Bodega del lote (o del stock sin lote) es exactamente 0,
-- inserta un ENTRADA_COMPRA en Bodega por lotes.stock_actual (con lote) o
-- productos.stock_base (sin lote). Pero esos valores son TOTALES de todas
-- las ubicaciones y el traslado no los reduce. Consecuencias verificadas:
--
--  1) Repetir un traslado ya hecho (Bodega en 0) duplica el stock: tras
--     trasladar 100 → el segundo traslado de 100 se acepta y el sistema ve
--     200 en Área de Venta con solo 100 reales. Pasa con lote y sin lote.
--  2) Mezcla lote / sin lote: pedir un traslado SIN lote de un producto
--     cuyo stock está todo en lotes "regulariza" stock_base completo y
--     crea stock sin lote de la nada.
--  3) Un dato legado se puede regularizar más de una vez.
--
-- CORRECCIÓN (la regularización legítima se conserva, acotada):
-- - CON LOTE: solo se regulariza si el saldo de ESE lote en Bodega es 0 y
--   ESE lote no tiene NINGÚN movimiento en ninguna ubicación (dato legado).
--   Cantidad: lotes.stock_actual de ese lote.
-- - SIN LOTE: solo se regulariza si el saldo sin lote del producto en
--   Bodega es 0 y el producto no tiene NINGÚN movimiento sin lote.
--   Cantidad: stock_base − Σ lotes.stock_actual del producto (el stock
--   que no está en lotes), nunca stock_base entero.
-- - Ambas condiciones se evalúan por separado: lo que ocurra con un lote
--   no habilita regularizar otro lote ni el stock sin lote, y viceversa.
-- - Tras regularizar, ya existen movimientos: no puede repetirse.
-- - Se valida que el lote pertenezca al producto.
-- - Fuera de esos casos, un traslado sin saldo en origen se rechaza con
--   'Stock insuficiente…', como cualquier otro.
--
-- Sin cambios: firma, permisos y autor de la migración 36 (solo admin,
-- identidad desde auth.uid()), candado por (producto, ubicación de
-- origen), regularización solo con origen Bodega Central, doble
-- movimiento TRASLADO_SALIDA / TRASLADO_ENTRADA ligado por traslado_id.
--
-- NO corrige datos ya duplicados en producción: para detectarlos, ver
-- supabase/diagnosticos/diagnostico_stock_fantasma_traslados.sql (solo
-- lectura). Cualquier corrección de datos es una decisión aparte.
-- =================================================================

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
  UUID_BODEGA_CENTRAL CONSTANT UUID := '11111111-1111-1111-1111-111111111111';
  v_usuario_id UUID := auth.uid();
  v_traslado_id UUID := uuid_generate_v4();
  v_stock_origen DECIMAL(12,3);
  v_legado DECIMAL(12,3);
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

  IF p_lote_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM lotes WHERE id = p_lote_id AND producto_id = p_producto_id
  ) THEN
    RAISE EXCEPTION 'El lote indicado no pertenece a este producto.';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(p_producto_id::text || '|' || p_ubicacion_origen_id::text, 0)
  );

  IF p_lote_id IS NOT NULL THEN
    -- Saldo de ESTE lote en la ubicación de origen
    SELECT COALESCE(SUM(
      CASE
        WHEN tipo_movimiento IN ('ENTRADA_COMPRA', 'TRASLADO_ENTRADA', 'AJUSTE_POSITIVO', 'AJUSTE_ENTRADA') THEN cantidad
        WHEN tipo_movimiento IN ('SALIDA_VENTA', 'TRASLADO_SALIDA', 'AJUSTE_NEGATIVO', 'AJUSTE_SALIDA', 'MERMA_VENCIDO') THEN -cantidad
        ELSE 0
      END
    ), 0) INTO v_stock_origen
    FROM movimientos_inventario
    WHERE lote_id = p_lote_id AND ubicacion_id = p_ubicacion_origen_id;

    -- Regularización legítima: ESTE lote nunca entró al Kardex.
    IF v_stock_origen = 0
       AND p_ubicacion_origen_id = UUID_BODEGA_CENTRAL
       AND NOT EXISTS (SELECT 1 FROM movimientos_inventario WHERE lote_id = p_lote_id) THEN
      SELECT COALESCE(stock_actual, 0) INTO v_legado
      FROM lotes
      WHERE id = p_lote_id;

      IF v_legado > 0 THEN
        INSERT INTO movimientos_inventario (
          producto_id, lote_id, ubicacion_id, tipo_movimiento, cantidad, usuario_id
        ) VALUES (
          p_producto_id, p_lote_id, p_ubicacion_origen_id, 'ENTRADA_COMPRA', v_legado, v_usuario_id
        );
        v_stock_origen := v_legado;
      END IF;
    END IF;
  ELSE
    -- Saldo SIN LOTE del producto en la ubicación de origen
    SELECT COALESCE(SUM(
      CASE
        WHEN tipo_movimiento IN ('ENTRADA_COMPRA', 'TRASLADO_ENTRADA', 'AJUSTE_POSITIVO', 'AJUSTE_ENTRADA') THEN cantidad
        WHEN tipo_movimiento IN ('SALIDA_VENTA', 'TRASLADO_SALIDA', 'AJUSTE_NEGATIVO', 'AJUSTE_SALIDA', 'MERMA_VENCIDO') THEN -cantidad
        ELSE 0
      END
    ), 0) INTO v_stock_origen
    FROM movimientos_inventario
    WHERE producto_id = p_producto_id AND lote_id IS NULL AND ubicacion_id = p_ubicacion_origen_id;

    -- Regularización legítima: el stock sin lote de este producto nunca
    -- entró al Kardex. Su cantidad excluye lo que está en lotes.
    IF v_stock_origen = 0
       AND p_ubicacion_origen_id = UUID_BODEGA_CENTRAL
       AND NOT EXISTS (
         SELECT 1 FROM movimientos_inventario
         WHERE producto_id = p_producto_id AND lote_id IS NULL
       ) THEN
      SELECT COALESCE(p.stock_base, 0)
             - COALESCE((SELECT SUM(l.stock_actual) FROM lotes l WHERE l.producto_id = p.id), 0)
        INTO v_legado
      FROM productos p
      WHERE p.id = p_producto_id;

      IF v_legado > 0 THEN
        INSERT INTO movimientos_inventario (
          producto_id, lote_id, ubicacion_id, tipo_movimiento, cantidad, usuario_id
        ) VALUES (
          p_producto_id, NULL, p_ubicacion_origen_id, 'ENTRADA_COMPRA', v_legado, v_usuario_id
        );
        v_stock_origen := v_legado;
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

-- Reafirmar permisos (CREATE OR REPLACE los conserva; se repite por claridad).
REVOKE EXECUTE ON FUNCTION realizar_traslado_inventario(UUID, UUID, UUID, UUID, DECIMAL, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION realizar_traslado_inventario(UUID, UUID, UUID, UUID, DECIMAL, UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
