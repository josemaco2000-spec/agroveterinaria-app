-- =================================================================
-- 38. Descuento por precio: porcentaje con precisión completa
--
-- El POS ahora pide el precio rebajado en quetzales y calcula el
-- porcentaje. registrar_venta_pos lo redondeaba a 2 decimales antes de
-- aplicarlo y, en productos de más de Q100, el precio ya no daba exacto:
-- Q850.00 a Q799.99 (5.883529%) se registraba a Q800.02.
--
-- También se puede fijar el total final de toda la venta (3 x Q10.00 por
-- Q25.00): el precio por unidad deja de ser de centavos exactos, así que
-- se redondea el subtotal de la línea y no el precio unitario.
--
-- Cambia, respecto a la 35, solo la precisión de v_descuento y
-- v_precio_efectivo y el redondeo del subtotal. Misma firma: conserva sus GRANT.
-- detalle_ventas.descuento_porcentaje sigue en 2 decimales (informativo);
-- el monto cobrado es detalle_ventas.subtotal.
-- Requiere la migración 35 (y esta, la 32, 33 y 34): para saber cuáles
-- faltan, ver supabase/diagnosticos/estado_migraciones.sql. No modifica datos. Se puede volver a ejecutar.
-- =================================================================

-- Sin la 35, CREATE OR REPLACE crearía una segunda firma ambigua.
DO $$
BEGIN
  IF to_regprocedure('public.registrar_venta_pos(jsonb, uuid, uuid, text, uuid, uuid, uuid, uuid, uuid, timestamptz, text)') IS NULL THEN
    RAISE EXCEPTION 'Falta aplicar la migración 35 antes de la 38.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION registrar_venta_pos(
  p_items JSONB,
  p_cliente_id UUID DEFAULT NULL,
  p_finca_id UUID DEFAULT NULL,
  p_tipo_pago TEXT DEFAULT 'EFECTIVO',
  p_usuario_id UUID DEFAULT NULL, -- Ignorado (ver migración 33). Se conserva por compatibilidad.
  p_ubicacion_id UUID DEFAULT '22222222-2222-2222-2222-222222222222', -- Área de Venta (POS)
  p_local_id UUID DEFAULT NULL,
  p_device_id UUID DEFAULT NULL,
  p_usuario_origen_id UUID DEFAULT NULL,
  p_fecha_operacion TIMESTAMP WITH TIME ZONE DEFAULT NULL,
  p_origen TEXT DEFAULT 'online'
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sesion UUID := auth.uid();
  v_offline BOOLEAN;
  v_autor UUID;
  v_fecha_operacion TIMESTAMP WITH TIME ZONE;
  v_venta_id UUID;
  v_detalle_id UUID;
  v_total DECIMAL(14,2) := 0;
  v_item JSONB;
  v_presentacion_id UUID;
  v_producto_id UUID;
  v_producto_cliente UUID;
  v_nombre_presentacion TEXT;
  v_unidad_base TEXT;
  v_cantidad DECIMAL(12,3);
  v_precio_catalogo DECIMAL(14,2);
  v_precio_cliente DECIMAL(14,2);
  v_precio_venta DECIMAL(14,2);
  v_descuento DECIMAL(13,10); -- Migración 38 (era 5,2).
  v_precio_efectivo DECIMAL(16,6); -- Migración 38 (era 14,2).
  v_factor_servidor DECIMAL(12,3);
  v_factor_cliente DECIMAL(12,3);
  v_factor_conversion DECIMAL(12,3);
  v_costo_base DECIMAL(14,4);
  v_saldo_actual DECIMAL(14,2);
  v_limite_credito DECIMAL(14,2);
  v_lineas JSONB := '[]'::JSONB;
  v_consumo JSONB;
  v_hay_conflicto BOOLEAN := false;
BEGIN
  IF v_sesion IS NULL THEN
    RAISE EXCEPTION 'Sesión no válida: inicia sesión para registrar ventas.';
  END IF;

  IF p_origen IS NULL OR p_origen NOT IN ('online', 'offline') THEN
    RAISE EXCEPTION 'Origen de venta inválido: %', p_origen;
  END IF;
  v_offline := p_origen = 'offline';

  -- Autor: quien hizo la venta, no quien sincroniza.
  v_autor := COALESCE(p_usuario_origen_id, v_sesion);
  IF v_autor <> v_sesion AND NOT es_admin(v_sesion) THEN
    RAISE EXCEPTION 'Solo el autor de la venta o un administrador puede sincronizarla.'
      USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM perfiles WHERE id = v_autor) THEN
    RAISE EXCEPTION 'El autor de la venta (%) no tiene perfil registrado.', v_autor;
  END IF;

  v_fecha_operacion := CASE WHEN v_offline THEN COALESCE(p_fecha_operacion, NOW()) ELSE NOW() END;

  -- Idempotencia (migración 28) + candado por local_id: dos reintentos
  -- simultáneos de la misma venta se serializan en vez de chocar.
  IF p_local_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('venta|' || p_local_id::text, 0));
    SELECT id INTO v_venta_id FROM ventas WHERE local_id = p_local_id;
    IF FOUND THEN
      RETURN v_venta_id;
    END IF;
  END IF;

  IF p_tipo_pago IS NULL OR p_tipo_pago NOT IN ('EFECTIVO', 'TRANSFERENCIA', 'CREDITO') THEN
    RAISE EXCEPTION 'Tipo de pago inválido: %', p_tipo_pago;
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'El carrito no puede estar vacío.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM ubicaciones WHERE id = p_ubicacion_id AND tipo = 'punto_venta' AND activo = true
  ) THEN
    RAISE EXCEPTION 'Las ventas POS solo pueden realizarse en ubicaciones tipo punto_venta. Ubicación solicitada no autorizada.';
  END IF;

  -- 1. Validar ítems y calcular el total ANTES de insertar nada.
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_presentacion_id  := (v_item->>'presentacion_id')::UUID;
    v_cantidad         := (v_item->>'cantidad')::DECIMAL;
    v_descuento        := COALESCE((v_item->>'descuento_porcentaje')::DECIMAL, 0);
    v_precio_cliente   := (v_item->>'precio_venta')::DECIMAL;
    v_producto_cliente := (v_item->>'producto_id')::UUID;
    v_factor_cliente   := (v_item->>'factor_conversion')::DECIMAL;

    IF v_presentacion_id IS NULL OR v_cantidad IS NULL OR v_cantidad <= 0 THEN
      RAISE EXCEPTION 'Ítem del carrito inválido: presentacion_id y cantidad (> 0) son obligatorios.';
    END IF;

    IF v_descuento < 0 OR v_descuento > 100 THEN
      RAISE EXCEPTION 'Descuento inválido (% por ciento): debe estar entre 0 y 100.', v_descuento;
    END IF;

    SELECT pr.producto_id, pr.precio_venta, COALESCE(pr.factor_conversion, 1), pr.nombre_presentacion, p.unidad_base
      INTO v_producto_id, v_precio_catalogo, v_factor_servidor, v_nombre_presentacion, v_unidad_base
    FROM presentaciones pr
    JOIN productos p ON p.id = pr.producto_id
    WHERE pr.id = v_presentacion_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'La presentación % ya no existe. Recarga el catálogo.', v_presentacion_id;
    END IF;

    IF v_producto_cliente IS NOT NULL AND v_producto_cliente <> v_producto_id THEN
      RAISE EXCEPTION 'Ítem del carrito inválido: la presentación no pertenece al producto indicado.';
    END IF;

    IF v_offline THEN
      -- Venta ya realizada: el precio y el factor con que se cobró/entregó
      -- son los del momento de la venta, aunque el catálogo haya cambiado.
      IF v_precio_cliente IS NULL OR v_precio_cliente < 0 THEN
        RAISE EXCEPTION 'La venta offline no trae un precio cobrado válido para "%".', v_nombre_presentacion;
      END IF;
      v_precio_venta := v_precio_cliente;
      v_factor_conversion := CASE WHEN v_factor_cliente > 0 THEN v_factor_cliente ELSE v_factor_servidor END;
    ELSE
      -- En línea: el ticket debe coincidir con el precio vigente (migración 33).
      IF v_precio_cliente IS NOT NULL AND abs(v_precio_cliente - v_precio_catalogo) > 0.005 THEN
        RAISE EXCEPTION 'El precio de "%" cambió (ticket: Q%, vigente: Q%). Recarga el catálogo y vuelve a cobrar.',
          v_nombre_presentacion, v_precio_cliente, v_precio_catalogo;
      END IF;
      v_precio_venta := v_precio_catalogo;
      v_factor_conversion := v_factor_servidor;
    END IF;

    SELECT COALESCE(pc.precio_costo, 0) INTO v_costo_base
    FROM productos_costos pc WHERE pc.producto_id = v_producto_id;
    v_costo_base := COALESCE(v_costo_base, 0);

    v_precio_efectivo := v_precio_venta * (1 - v_descuento / 100);
    v_total := v_total + ROUND(v_cantidad * v_precio_efectivo, 2);

    v_lineas := v_lineas || jsonb_build_object(
      'presentacion_id', v_presentacion_id,
      'producto_id', v_producto_id,
      'unidad_base', v_unidad_base,
      'cantidad', v_cantidad,
      'precio_unitario', v_precio_venta,
      'precio_catalogo', v_precio_catalogo,
      'descuento', v_descuento,
      'precio_efectivo', v_precio_efectivo,
      'factor_conversion', v_factor_conversion,
      'cantidad_base', v_cantidad * v_factor_conversion,
      'costo_unitario', v_factor_conversion * v_costo_base,
      'detalle_local_id', NULLIF(v_item->>'detalle_local_id', ''),
      'lotes', CASE WHEN jsonb_typeof(v_item->'lotes') = 'array' THEN v_item->'lotes' ELSE NULL END,
      'vencido', COALESCE((v_item->>'vencido')::BOOLEAN, false)
    );
  END LOOP;

  -- 2. Crédito (fila bloqueada)
  IF p_tipo_pago = 'CREDITO' THEN
    IF p_cliente_id IS NULL THEN
      RAISE EXCEPTION 'No se puede realizar una venta a crédito a Consumidor Final.';
    END IF;

    SELECT saldo_actual, limite_credito INTO v_saldo_actual, v_limite_credito
    FROM clientes WHERE id = p_cliente_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cliente no encontrado.';
    END IF;

    IF (COALESCE(v_saldo_actual, 0) + v_total) > COALESCE(v_limite_credito, 0) THEN
      RAISE EXCEPTION 'Límite de crédito excedido. Disponible: %, Requerido: %',
        GREATEST(0, COALESCE(v_limite_credito, 0) - COALESCE(v_saldo_actual, 0)), v_total;
    END IF;
  END IF;

  -- 3. Cabecera
  INSERT INTO ventas (
    total, estado_factura, cliente_id, finca_id, tipo_pago, local_id, usuario_id,
    fecha_venta, device_id, origen, sincronizado_en, sincronizado_por
  ) VALUES (
    v_total, 'pendiente', p_cliente_id, p_finca_id, p_tipo_pago, p_local_id, v_autor,
    v_fecha_operacion, p_device_id, p_origen,
    CASE WHEN v_offline THEN NOW() END,
    CASE WHEN v_offline THEN v_sesion END
  )
  RETURNING id INTO v_venta_id;

  -- 4. Detalle + salida de stock
  FOR v_item IN SELECT * FROM jsonb_array_elements(v_lineas)
  LOOP
    INSERT INTO detalle_ventas (
      venta_id, presentacion_id, cantidad, subtotal, costo_unitario,
      detalle_local_id, precio_unitario, descuento_porcentaje, precio_catalogo,
      factor_conversion, cantidad_base, lotes_sugeridos, advertencia_vencimiento
    ) VALUES (
      v_venta_id,
      (v_item->>'presentacion_id')::UUID,
      (v_item->>'cantidad')::DECIMAL,
      ROUND((v_item->>'cantidad')::DECIMAL * (v_item->>'precio_efectivo')::DECIMAL, 2),
      (v_item->>'costo_unitario')::DECIMAL,
      (v_item->>'detalle_local_id')::UUID,
      (v_item->>'precio_unitario')::DECIMAL,
      (v_item->>'descuento')::DECIMAL,
      (v_item->>'precio_catalogo')::DECIMAL,
      (v_item->>'factor_conversion')::DECIMAL,
      (v_item->>'cantidad_base')::DECIMAL,
      NULLIF(v_item->'lotes', 'null'::jsonb),
      (v_item->>'vencido')::BOOLEAN
    )
    RETURNING id INTO v_detalle_id;

    IF NOT v_offline THEN
      -- En línea: FEFO estricto, stock insuficiente revierte TODO.
      PERFORM procesar_salida_fefo(
        (v_item->>'producto_id')::UUID,
        (v_item->>'cantidad_base')::DECIMAL,
        v_venta_id,
        v_autor,
        p_ubicacion_id
      );
    ELSE
      v_consumo := consumir_stock_venta_offline(
        (v_item->>'producto_id')::UUID,
        (v_item->>'cantidad_base')::DECIMAL,
        v_item->'lotes',
        v_venta_id,
        v_autor,
        p_ubicacion_id,
        p_device_id,
        v_fecha_operacion,
        v_sesion
      );

      IF (v_consumo->>'deficit')::DECIMAL > 0 THEN
        v_hay_conflicto := true;
        INSERT INTO conflictos_inventario (
          tipo, estado, local_id, venta_id, detalle_venta_id, detalle_local_id,
          device_id, usuario_origen_id, sincronizado_por, fecha_operacion, sincronizado_en,
          producto_id, presentacion_id, lote_id, ubicacion_id, unidad_base,
          cantidad_presentacion, cantidad_solicitada, cantidad_cubierta, cantidad_disponible,
          deficit, lotes_sugeridos, detalle
        ) VALUES (
          'STOCK_INSUFICIENTE', 'pendiente', p_local_id, v_venta_id, v_detalle_id,
          (v_item->>'detalle_local_id')::UUID,
          p_device_id, v_autor, v_sesion, v_fecha_operacion, NOW(),
          (v_item->>'producto_id')::UUID, (v_item->>'presentacion_id')::UUID,
          (v_consumo->>'lote_sin_cubrir')::UUID, p_ubicacion_id, v_item->>'unidad_base',
          (v_item->>'cantidad')::DECIMAL,
          (v_item->>'cantidad_base')::DECIMAL,
          (v_consumo->>'cubierto')::DECIMAL,
          (v_consumo->>'disponible')::DECIMAL,
          (v_consumo->>'deficit')::DECIMAL,
          NULLIF(v_item->'lotes', 'null'::jsonb),
          format('Stock insuficiente al sincronizar venta offline: disponible %s, solicitado %s, descontado %s, faltante %s %s.',
            v_consumo->>'disponible', v_item->>'cantidad_base', v_consumo->>'cubierto',
            v_consumo->>'deficit', COALESCE(v_item->>'unidad_base', ''))
        );
      END IF;
    END IF;
  END LOOP;

  IF v_hay_conflicto THEN
    UPDATE ventas SET conflicto_stock = true WHERE id = v_venta_id;
  END IF;

  -- 5. Crédito: actualizar saldo (fila ya bloqueada)
  IF p_tipo_pago = 'CREDITO' THEN
    UPDATE clientes SET saldo_actual = COALESCE(saldo_actual, 0) + v_total WHERE id = p_cliente_id;
  END IF;

  RETURN v_venta_id;
END;
$$;

NOTIFY pgrst, 'reload schema';
