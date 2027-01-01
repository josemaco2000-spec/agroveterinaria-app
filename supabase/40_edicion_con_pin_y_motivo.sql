-- =================================================================
-- 40. Editar y dar de baja productos, ventas y compras con PIN y motivo
-- =================================================================
-- Toda corrección pasa por una función de este archivo, que exige:
--   1) sesión de administrador,  2) PIN de autorización correcto y
--   3) motivo escrito (10 letras o más).
-- Si falta algo no se guarda NADA y el mensaje dice qué falta. El motivo,
-- lo que cambió y quién autorizó quedan en el Kardex:
--   - si la edición mueve existencias, en ese movimiento (AJUSTE_* o
--     SALIDA_VENTA con la venta/compra como referencia);
--   - si no mueve existencias (un nombre, un precio), en una fila nueva de
--     tipo EDICION con cantidad 0, que no afecta ningún cálculo de stock.
--
-- NADA SE BORRA: eliminar un producto lo da de baja (productos.activo =
-- false) y una presentación deja de venderse (usable_en_venta = false).
-- Las ventas y compras viejas siguen mostrando su nombre. Una venta o
-- compra anulada conserva sus renglones en cantidad 0 (anulada_en).
--
-- Requiere la 36. No cambia datos existentes al aplicarse. Se puede volver
-- a ejecutar.
-- =================================================================

DO $$
BEGIN
  IF to_regclass('public.conflictos_inventario') IS NULL THEN
    RAISE EXCEPTION 'Falta aplicar la migración 35 antes de la 40.';
  END IF;
  -- Las filas EDICION llevan cantidad 0.
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.movimientos_inventario'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) ~ 'cantidad > '
  ) THEN
    RAISE EXCEPTION 'movimientos_inventario no acepta cantidad 0: no se aplicó nada, avisar antes de continuar.';
  END IF;
END;
$$;

ALTER TABLE productos ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE ventas ADD COLUMN IF NOT EXISTS anulada_en TIMESTAMP WITH TIME ZONE;
ALTER TABLE compras ADD COLUMN IF NOT EXISTS anulada_en TIMESTAMP WITH TIME ZONE;
-- Producción ya las tiene (ver migración 36); aquí se alinea el repositorio.
ALTER TABLE detalle_compras ADD COLUMN IF NOT EXISTS numero_lote TEXT;
ALTER TABLE detalle_compras ADD COLUMN IF NOT EXISTS fecha_vencimiento DATE;

ALTER TABLE movimientos_inventario DROP CONSTRAINT IF EXISTS movimientos_inventario_tipo_movimiento_check;
ALTER TABLE movimientos_inventario ADD CONSTRAINT movimientos_inventario_tipo_movimiento_check
  CHECK (tipo_movimiento IN (
    'ENTRADA_COMPRA', 'SALIDA_VENTA', 'TRASLADO_SALIDA', 'TRASLADO_ENTRADA',
    'AJUSTE_ENTRADA', 'AJUSTE_SALIDA', 'MERMA_VENCIDO', 'AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO',
    'EDICION'
  ));

-- -----------------------------------------------------------------
-- 1. Piezas internas (sin permiso para llamarlas desde la aplicación)
-- -----------------------------------------------------------------

-- Devuelve el nombre de quien autorizó, o falla diciendo TODO lo que falta.
CREATE OR REPLACE FUNCTION edicion_autorizar(p_pin TEXT, p_motivo TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_autoriza TEXT;
  v_falta TEXT[] := '{}';
BEGIN
  IF auth.uid() IS NULL OR NOT es_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Solo un administrador puede editar registros.';
  END IF;

  IF length(trim(COALESCE(p_motivo, ''))) < 10 THEN
    v_falta := v_falta || 'el motivo del cambio (mínimo 10 letras)'::TEXT;
  END IF;

  IF trim(COALESCE(p_pin, '')) = '' THEN
    v_falta := v_falta || 'el PIN de autorización'::TEXT;
  ELSE
    SELECT COALESCE(NULLIF(nombre_completo, ''), 'Administrador') INTO v_autoriza
    FROM perfiles WHERE rol = 'admin' AND pin_autorizacion = trim(p_pin)
    ORDER BY (id = auth.uid()) DESC LIMIT 1;
    IF NOT FOUND THEN
      v_falta := v_falta || 'un PIN de autorización correcto'::TEXT;
    END IF;
  END IF;

  IF cardinality(v_falta) > 0 THEN
    RAISE EXCEPTION 'No se guardó el cambio. Falta: %.', array_to_string(v_falta, ' y ');
  END IF;
  RETURN v_autoriza;
END;
$$;

CREATE OR REPLACE FUNCTION edicion_signo(p_tipo TEXT)
RETURNS INT
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_tipo IN ('ENTRADA_COMPRA', 'TRASLADO_ENTRADA', 'AJUSTE_POSITIVO', 'AJUSTE_ENTRADA') THEN 1
    WHEN p_tipo IN ('SALIDA_VENTA', 'TRASLADO_SALIDA', 'AJUSTE_NEGATIVO', 'AJUSTE_SALIDA', 'MERMA_VENCIDO') THEN -1
    ELSE 0 END;
$$;

-- Fila de Kardex sin movimiento de existencias.
CREATE OR REPLACE FUNCTION edicion_anotar(p_producto_id UUID, p_referencia_id UUID, p_texto TEXT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO movimientos_inventario (producto_id, tipo_movimiento, cantidad, referencia_id, usuario_id, observaciones)
  VALUES (p_producto_id, 'EDICION', 0, p_referencia_id, auth.uid(), p_texto);
$$;

-- Movimiento de existencias por una edición: Kardex, lote y total del producto.
CREATE OR REPLACE FUNCTION edicion_mover(
  p_producto_id UUID, p_lote_id UUID, p_ubicacion_id UUID, p_tipo TEXT,
  p_cantidad DECIMAL(12,3), p_referencia_id UUID, p_texto TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_delta DECIMAL(12,3) := p_cantidad * edicion_signo(p_tipo);
BEGIN
  INSERT INTO movimientos_inventario (producto_id, lote_id, ubicacion_id, tipo_movimiento, cantidad, referencia_id, usuario_id, observaciones)
  VALUES (p_producto_id, p_lote_id, p_ubicacion_id, p_tipo, p_cantidad, p_referencia_id, auth.uid(), p_texto);
  UPDATE lotes SET stock_actual = stock_actual + v_delta WHERE id = p_lote_id;
  UPDATE productos SET stock_base = stock_base + v_delta WHERE id = p_producto_id;
END;
$$;

-- Mismo candado que ventas, traslados y ajustes, en todas las ubicaciones y
-- siempre en el mismo orden (para que dos ediciones no se bloqueen entre sí).
CREATE OR REPLACE FUNCTION edicion_bloquear_stock(p_producto_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  u RECORD;
BEGIN
  FOR u IN SELECT id FROM ubicaciones ORDER BY id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(p_producto_id::text || '|' || u.id::text, 0));
  END LOOP;
END;
$$;

-- -----------------------------------------------------------------
-- 2. Productos y presentaciones
-- -----------------------------------------------------------------
-- p_cambios solo trae lo que cambió; lo que no viene se queda igual.
CREATE OR REPLACE FUNCTION editar_producto(p_producto_id UUID, p_cambios JSONB, p_pin TEXT, p_motivo TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_autoriza TEXT := edicion_autorizar(p_pin, p_motivo);
  v_antes productos;
  v_nuevo productos;
  v_costo_antes DECIMAL;
  v_costo DECIMAL;
  v_otro TEXT;
  v_txt TEXT[] := '{}';
BEGIN
  SELECT * INTO v_antes FROM productos WHERE id = p_producto_id AND activo FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El producto no existe o ya fue eliminado.';
  END IF;
  v_nuevo := v_antes;
  IF p_cambios ? 'nombre' THEN v_nuevo.nombre := trim(COALESCE(p_cambios->>'nombre', '')); END IF;
  IF p_cambios ? 'codigo_barras' THEN v_nuevo.codigo_barras := NULLIF(trim(p_cambios->>'codigo_barras'), ''); END IF;
  IF p_cambios ? 'categoria' THEN v_nuevo.categoria := trim(COALESCE(p_cambios->>'categoria', '')); END IF;
  IF p_cambios ? 'unidad_base' THEN v_nuevo.unidad_base := trim(COALESCE(p_cambios->>'unidad_base', '')); END IF;
  IF p_cambios ? 'es_afecto_iva' THEN v_nuevo.es_afecto_iva := (p_cambios->>'es_afecto_iva')::BOOLEAN; END IF;
  IF p_cambios ? 'imagen_url' THEN v_nuevo.imagen_url := p_cambios->>'imagen_url'; END IF;

  IF v_nuevo.nombre = '' THEN RAISE EXCEPTION 'Falta el nombre del producto.'; END IF;
  IF v_nuevo.unidad_base = '' THEN RAISE EXCEPTION 'Falta la unidad base del producto.'; END IF;
  IF v_nuevo.categoria = '' THEN RAISE EXCEPTION 'Falta la categoría del producto.'; END IF;
  SELECT nombre INTO v_otro FROM productos WHERE codigo_barras = v_nuevo.codigo_barras AND id <> p_producto_id;
  IF FOUND THEN RAISE EXCEPTION 'Ese código de barras ya lo usa "%".', v_otro; END IF;

  SELECT precio_costo INTO v_costo_antes FROM productos_costos WHERE producto_id = p_producto_id;
  v_costo_antes := COALESCE(v_costo_antes, 0);
  v_costo := v_costo_antes;
  IF p_cambios ? 'precio_costo' THEN
    v_costo := (p_cambios->>'precio_costo')::DECIMAL;
    IF v_costo IS NULL OR v_costo < 0 THEN RAISE EXCEPTION 'Falta un costo válido (0 o más).'; END IF;
  END IF;

  IF v_nuevo.nombre IS DISTINCT FROM v_antes.nombre THEN
    v_txt := v_txt || format('nombre "%s" → "%s"', v_antes.nombre, v_nuevo.nombre); END IF;
  IF v_nuevo.codigo_barras IS DISTINCT FROM v_antes.codigo_barras THEN
    v_txt := v_txt || format('código %s → %s', COALESCE(v_antes.codigo_barras, 'ninguno'), COALESCE(v_nuevo.codigo_barras, 'ninguno')); END IF;
  IF v_nuevo.categoria IS DISTINCT FROM v_antes.categoria THEN
    v_txt := v_txt || format('categoría %s → %s', COALESCE(v_antes.categoria, 'ninguna'), v_nuevo.categoria); END IF;
  IF v_nuevo.unidad_base IS DISTINCT FROM v_antes.unidad_base THEN
    v_txt := v_txt || format('unidad base %s → %s', v_antes.unidad_base, v_nuevo.unidad_base); END IF;
  IF v_nuevo.es_afecto_iva IS DISTINCT FROM v_antes.es_afecto_iva THEN
    v_txt := v_txt || (CASE WHEN v_nuevo.es_afecto_iva THEN 'pasa a afecto a IVA' ELSE 'pasa a exento de IVA' END); END IF;
  IF v_nuevo.imagen_url IS DISTINCT FROM v_antes.imagen_url THEN v_txt := v_txt || 'imagen'::TEXT; END IF;
  IF v_costo <> v_costo_antes THEN
    v_txt := v_txt || format('costo Q%s → Q%s', round(v_costo_antes, 2), round(v_costo, 2)); END IF;
  IF cardinality(v_txt) = 0 THEN RAISE EXCEPTION 'No hay ningún cambio que guardar.'; END IF;

  UPDATE productos SET nombre = v_nuevo.nombre, codigo_barras = v_nuevo.codigo_barras, categoria = v_nuevo.categoria,
    unidad_base = v_nuevo.unidad_base, es_afecto_iva = v_nuevo.es_afecto_iva, imagen_url = v_nuevo.imagen_url
  WHERE id = p_producto_id;
  IF v_costo <> v_costo_antes THEN
    INSERT INTO productos_costos (producto_id, precio_costo) VALUES (p_producto_id, v_costo)
    ON CONFLICT (producto_id) DO UPDATE SET precio_costo = EXCLUDED.precio_costo, actualizado_en = NOW();
  END IF;

  PERFORM edicion_anotar(p_producto_id, NULL,
    format('Producto editado: %s. Motivo: %s. Autorizó: %s', array_to_string(v_txt, '; '), trim(p_motivo), v_autoriza));
END;
$$;

CREATE OR REPLACE FUNCTION editar_presentacion(p_presentacion_id UUID, p_cambios JSONB, p_pin TEXT, p_motivo TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_autoriza TEXT := edicion_autorizar(p_pin, p_motivo);
  v_antes presentaciones;
  v_nombre TEXT;
  v_factor DECIMAL;
  v_precio DECIMAL;
  v_txt TEXT[] := '{}';
BEGIN
  SELECT * INTO v_antes FROM presentaciones WHERE id = p_presentacion_id AND usable_en_venta FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La presentación no existe o ya fue eliminada.';
  END IF;
  v_nombre := CASE WHEN p_cambios ? 'nombre' THEN trim(COALESCE(p_cambios->>'nombre', '')) ELSE v_antes.nombre_presentacion END;
  v_factor := CASE WHEN p_cambios ? 'factor' THEN (p_cambios->>'factor')::DECIMAL ELSE v_antes.factor_conversion END;
  v_precio := CASE WHEN p_cambios ? 'precio' THEN (p_cambios->>'precio')::DECIMAL ELSE v_antes.precio_venta END;
  IF v_nombre = '' THEN RAISE EXCEPTION 'Falta el nombre de la presentación.'; END IF;
  IF v_factor IS NULL OR v_factor <= 0 THEN RAISE EXCEPTION 'Falta un factor de conversión mayor a 0.'; END IF;
  IF v_precio IS NULL OR v_precio < 0 THEN RAISE EXCEPTION 'Falta un precio de venta válido (0 o más).'; END IF;

  IF v_nombre <> v_antes.nombre_presentacion THEN
    v_txt := v_txt || format('nombre "%s" → "%s"', v_antes.nombre_presentacion, v_nombre); END IF;
  IF v_factor <> v_antes.factor_conversion THEN
    v_txt := v_txt || format('factor %s → %s', trim_scale(v_antes.factor_conversion), trim_scale(v_factor)); END IF;
  IF v_precio <> v_antes.precio_venta THEN
    v_txt := v_txt || format('precio Q%s → Q%s', round(v_antes.precio_venta, 2), round(v_precio, 2)); END IF;
  IF cardinality(v_txt) = 0 THEN RAISE EXCEPTION 'No hay ningún cambio que guardar.'; END IF;

  UPDATE presentaciones SET nombre_presentacion = v_nombre, factor_conversion = v_factor, precio_venta = v_precio
  WHERE id = p_presentacion_id;
  PERFORM edicion_anotar(v_antes.producto_id, NULL,
    format('Presentación "%s" editada: %s. Motivo: %s. Autorizó: %s', v_antes.nombre_presentacion, array_to_string(v_txt, '; '), trim(p_motivo), v_autoriza));
END;
$$;

CREATE OR REPLACE FUNCTION eliminar_presentacion(p_presentacion_id UUID, p_pin TEXT, p_motivo TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_autoriza TEXT := edicion_autorizar(p_pin, p_motivo);
  v_pres presentaciones;
BEGIN
  UPDATE presentaciones SET usable_en_venta = false, usable_en_compra = false
  WHERE id = p_presentacion_id AND usable_en_venta RETURNING * INTO v_pres;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La presentación no existe o ya fue eliminada.';
  END IF;
  PERFORM edicion_anotar(v_pres.producto_id, NULL,
    format('Presentación "%s" (Q%s) eliminada. Motivo: %s. Autorizó: %s', v_pres.nombre_presentacion, round(v_pres.precio_venta, 2), trim(p_motivo), v_autoriza));
END;
$$;

-- Da de baja el producto. Lo que quedaba en existencia sale del Kardex con
-- el mismo motivo, lote por lote: el inventario no desaparece sin explicación.
CREATE OR REPLACE FUNCTION eliminar_producto(p_producto_id UUID, p_pin TEXT, p_motivo TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_autoriza TEXT := edicion_autorizar(p_pin, p_motivo);
  v_prod productos;
  v_saldo RECORD;
  v_texto TEXT;
BEGIN
  PERFORM edicion_bloquear_stock(p_producto_id);
  SELECT * INTO v_prod FROM productos WHERE id = p_producto_id AND activo FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El producto no existe o ya fue eliminado.';
  END IF;
  v_texto := format('Producto eliminado%s. Motivo: %s. Autorizó: %s',
    CASE WHEN v_prod.codigo_barras IS NOT NULL THEN ' (código ' || v_prod.codigo_barras || ')' ELSE '' END, trim(p_motivo), v_autoriza);

  FOR v_saldo IN
    SELECT lote_id, ubicacion_id, SUM(cantidad * edicion_signo(tipo_movimiento)) AS cantidad
    FROM movimientos_inventario WHERE producto_id = p_producto_id
    GROUP BY lote_id, ubicacion_id HAVING SUM(cantidad * edicion_signo(tipo_movimiento)) > 0
  LOOP
    PERFORM edicion_mover(p_producto_id, v_saldo.lote_id, v_saldo.ubicacion_id, 'AJUSTE_SALIDA', v_saldo.cantidad, NULL, v_texto);
  END LOOP;
  PERFORM edicion_anotar(p_producto_id, NULL, v_texto);

  -- El código de barras queda libre para otro producto.
  UPDATE productos SET activo = false, stock_base = 0, codigo_barras = NULL WHERE id = p_producto_id;
  UPDATE lotes SET stock_actual = 0 WHERE producto_id = p_producto_id;
  UPDATE presentaciones SET usable_en_venta = false, usable_en_compra = false WHERE producto_id = p_producto_id;
END;
$$;

-- -----------------------------------------------------------------
-- 3. Ventas
-- -----------------------------------------------------------------
-- p_cambios: { cliente_id, tipo_pago, numero_factura, anular: true,
--              items: [{ id (detalle), cantidad, precio (por unidad) }] }
CREATE OR REPLACE FUNCTION editar_venta(p_venta_id UUID, p_cambios JSONB, p_pin TEXT, p_motivo TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c_area CONSTANT UUID := '22222222-2222-2222-2222-222222222222';
  v_autoriza TEXT := edicion_autorizar(p_pin, p_motivo);
  v_venta ventas;
  v_anular BOOLEAN := COALESCE((p_cambios->>'anular')::BOOLEAN, false);
  v_cliente UUID;
  v_cliente_antes TEXT;
  v_cliente_nuevo TEXT;
  v_tipo TEXT;
  v_factura TEXT;
  v_total DECIMAL(14,2);
  v_d RECORD;
  v_item JSONB;
  v_cantidad DECIMAL(12,3);
  v_precio DECIMAL;
  v_precio_antes DECIMAL;
  v_subtotal DECIMAL(14,2);
  v_txt TEXT[] := '{}';
  v_texto TEXT;
  v_tocados UUID[] := '{}';  -- productos con algún cambio de renglón
  v_stock JSONB := '{}'::JSONB; -- producto -> cambio de cantidad base
  v_producto UUID;
  v_delta DECIMAL(12,3);
  v_quedan DECIMAL(12,3);
  v_regresar DECIMAL(12,3);
  v_toma DECIMAL(12,3);
  v_movio BOOLEAN;
  v_saldo DECIMAL;
  v_limite DECIMAL;
BEGIN
  SELECT * INTO v_venta FROM ventas WHERE id = p_venta_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La venta no existe.'; END IF;
  IF v_venta.anulada_en IS NOT NULL THEN RAISE EXCEPTION 'Esta venta ya fue anulada: no se puede editar.'; END IF;

  -- a) Renglones
  FOR v_d IN
    SELECT d.id, d.cantidad, d.subtotal, d.precio_unitario, pr.producto_id, p.nombre, pr.nombre_presentacion,
           COALESCE(d.factor_conversion, pr.factor_conversion, 1) AS factor
    FROM detalle_ventas d
    JOIN presentaciones pr ON pr.id = d.presentacion_id
    JOIN productos p ON p.id = pr.producto_id
    WHERE d.venta_id = p_venta_id ORDER BY pr.producto_id, d.id
  LOOP
    SELECT i INTO v_item FROM jsonb_array_elements(COALESCE(p_cambios->'items', '[]'::JSONB)) i WHERE (i->>'id')::UUID = v_d.id;
    CONTINUE WHEN v_item IS NULL AND NOT v_anular;

    v_precio_antes := CASE WHEN v_d.cantidad > 0 THEN v_d.subtotal / v_d.cantidad ELSE COALESCE(v_d.precio_unitario, 0) END;
    v_cantidad := CASE WHEN v_anular THEN 0 WHEN v_item ? 'cantidad' THEN (v_item->>'cantidad')::DECIMAL ELSE v_d.cantidad END;
    v_precio := CASE WHEN NOT v_anular AND v_item ? 'precio' THEN (v_item->>'precio')::DECIMAL ELSE v_precio_antes END;
    IF v_cantidad IS NULL OR v_cantidad < 0 THEN RAISE EXCEPTION 'Falta una cantidad válida (0 o más) en "%".', v_d.nombre; END IF;
    IF v_precio IS NULL OR v_precio < 0 THEN RAISE EXCEPTION 'Falta un precio válido (0 o más) en "%".', v_d.nombre; END IF;
    v_subtotal := round(v_cantidad * v_precio, 2);
    CONTINUE WHEN v_cantidad = v_d.cantidad AND v_subtotal = round(v_d.subtotal, 2);

    IF v_cantidad <> v_d.cantidad THEN
      v_txt := v_txt || format('%s (%s) cantidad %s → %s', v_d.nombre, v_d.nombre_presentacion, trim_scale(v_d.cantidad), trim_scale(v_cantidad));
      v_stock := v_stock || jsonb_build_object(v_d.producto_id::TEXT,
        COALESCE((v_stock->>v_d.producto_id::TEXT)::DECIMAL, 0) + (v_cantidad - v_d.cantidad) * v_d.factor);
    END IF;
    IF NOT v_anular AND v_item ? 'precio' AND round(v_precio, 2) <> round(v_precio_antes, 2) THEN
      v_txt := v_txt || format('%s (%s) precio Q%s → Q%s', v_d.nombre, v_d.nombre_presentacion, round(v_precio_antes, 2), round(v_precio, 2));
    END IF;
    IF NOT v_d.producto_id = ANY (v_tocados) THEN v_tocados := v_tocados || v_d.producto_id; END IF;

    UPDATE detalle_ventas SET cantidad = v_cantidad, subtotal = v_subtotal, cantidad_base = v_cantidad * v_d.factor,
      precio_unitario = CASE WHEN v_item ? 'precio' AND NOT v_anular THEN v_precio ELSE precio_unitario END,
      descuento_porcentaje = CASE WHEN v_item ? 'precio' AND NOT v_anular THEN 0 ELSE descuento_porcentaje END
    WHERE id = v_d.id;
  END LOOP;

  IF v_anular OR cardinality(v_tocados) > 0 THEN
    SELECT COALESCE(SUM(subtotal), 0) INTO v_total FROM detalle_ventas WHERE venta_id = p_venta_id;
    -- Sin nada vendido, la venta queda anulada.
    v_anular := v_anular OR NOT EXISTS (SELECT 1 FROM detalle_ventas WHERE venta_id = p_venta_id AND cantidad > 0);
  ELSE
    v_total := v_venta.total;
  END IF;
  IF v_anular THEN v_total := 0; END IF;

  -- b) Encabezado
  v_cliente := CASE WHEN p_cambios ? 'cliente_id' THEN NULLIF(p_cambios->>'cliente_id', '')::UUID ELSE v_venta.cliente_id END;
  v_tipo := CASE WHEN p_cambios ? 'tipo_pago' THEN p_cambios->>'tipo_pago' ELSE v_venta.tipo_pago END;
  v_factura := v_venta.numero_factura_fisica;
  IF p_cambios ? 'tipo_pago' AND (v_tipo IS NULL OR v_tipo NOT IN ('EFECTIVO', 'TRANSFERENCIA', 'CREDITO')) THEN
    RAISE EXCEPTION 'Falta un tipo de pago válido.';
  END IF;
  IF v_tipo = 'CREDITO' AND v_cliente IS NULL THEN
    RAISE EXCEPTION 'Falta el cliente: una venta a crédito no puede ser de Consumidor Final.';
  END IF;
  IF p_cambios ? 'numero_factura' THEN
    v_factura := trim(COALESCE(p_cambios->>'numero_factura', ''));
    IF v_factura = '' THEN RAISE EXCEPTION 'Falta el número de factura.'; END IF;
  END IF;

  IF v_cliente IS DISTINCT FROM v_venta.cliente_id THEN
    SELECT nombre INTO v_cliente_antes FROM clientes WHERE id = v_venta.cliente_id;
    SELECT nombre INTO v_cliente_nuevo FROM clientes WHERE id = v_cliente;
    IF v_cliente IS NOT NULL AND v_cliente_nuevo IS NULL THEN RAISE EXCEPTION 'El cliente elegido no existe.'; END IF;
    v_txt := v_txt || format('cliente %s → %s', COALESCE(v_cliente_antes, 'Consumidor Final'), COALESCE(v_cliente_nuevo, 'Consumidor Final'));
  END IF;
  IF v_tipo IS DISTINCT FROM v_venta.tipo_pago THEN
    v_txt := v_txt || format('pago %s → %s', COALESCE(v_venta.tipo_pago, 'sin tipo'), v_tipo); END IF;
  IF v_factura IS DISTINCT FROM v_venta.numero_factura_fisica THEN
    v_txt := v_txt || format('factura %s → %s', COALESCE(v_venta.numero_factura_fisica, 'ninguna'), v_factura); END IF;
  IF cardinality(v_txt) = 0 AND cardinality(v_tocados) = 0 AND NOT v_anular THEN
    RAISE EXCEPTION 'No hay ningún cambio que guardar.';
  END IF;
  IF v_total <> v_venta.total THEN
    v_txt := v_txt || format('total Q%s → Q%s', round(v_venta.total, 2), v_total); END IF;

  -- c) Saldo de crédito: se quita lo viejo y se carga lo nuevo. Un saldo
  --    negativo es dinero a favor del cliente (ya había abonado).
  IF (v_venta.tipo_pago = 'CREDITO' OR v_tipo = 'CREDITO')
     AND (v_total <> v_venta.total OR v_cliente IS DISTINCT FROM v_venta.cliente_id OR v_tipo IS DISTINCT FROM v_venta.tipo_pago) THEN
    PERFORM 1 FROM clientes WHERE id IN (v_venta.cliente_id, v_cliente) ORDER BY id FOR UPDATE;
    SELECT saldo_actual INTO v_saldo FROM clientes WHERE id = v_cliente;
    IF v_venta.tipo_pago = 'CREDITO' THEN
      UPDATE clientes SET saldo_actual = saldo_actual - v_venta.total WHERE id = v_venta.cliente_id;
    END IF;
    IF v_tipo = 'CREDITO' THEN
      UPDATE clientes SET saldo_actual = saldo_actual + v_total WHERE id = v_cliente
      RETURNING limite_credito, v_saldo - saldo_actual INTO v_limite, v_delta;
      SELECT saldo_actual INTO v_saldo FROM clientes WHERE id = v_cliente;
      -- Solo se exige el límite si el cliente termina debiendo más que antes.
      IF v_delta < 0 AND v_saldo > v_limite THEN
        RAISE EXCEPTION 'Límite de crédito excedido: el cliente quedaría debiendo Q% y su límite es Q%.', round(v_saldo, 2), round(v_limite, 2);
      END IF;
    END IF;
  END IF;

  UPDATE ventas SET total = v_total, cliente_id = v_cliente, tipo_pago = v_tipo, numero_factura_fisica = v_factura,
    finca_id = CASE WHEN v_cliente IS DISTINCT FROM v_venta.cliente_id THEN NULL ELSE finca_id END,
    anulada_en = CASE WHEN v_anular THEN NOW() END
  WHERE id = p_venta_id;

  v_texto := format('Venta #%s %s: %s. Motivo: %s. Autorizó: %s', left(p_venta_id::TEXT, 8),
    CASE WHEN v_anular THEN 'ANULADA' ELSE 'editada' END, array_to_string(v_txt, '; '), trim(p_motivo), v_autoriza);

  -- d) Existencias y Kardex
  FOREACH v_producto IN ARRAY v_tocados LOOP
    v_delta := COALESCE((v_stock->>v_producto::TEXT)::DECIMAL, 0);
    v_movio := false;
    IF v_delta <> 0 THEN PERFORM edicion_bloquear_stock(v_producto); END IF;

    IF v_delta > 0 THEN
      -- Se vendió más: sale por FEFO del Área de Venta (falla si no alcanza).
      PERFORM procesar_salida_fefo(v_producto, v_delta, p_venta_id, auth.uid(), c_area);
      UPDATE movimientos_inventario SET observaciones = v_texto
      WHERE referencia_id = p_venta_id AND producto_id = v_producto AND tipo_movimiento = 'SALIDA_VENTA'
        AND created_at = NOW() AND observaciones IS NULL;
      v_movio := true;
    ELSIF v_delta < 0 THEN
      -- Se vendió menos: regresa a los mismos lotes y lugares de donde salió.
      -- Si una venta sin internet quedó con faltante, lo que nunca se descontó
      -- tampoco se regresa.
      SELECT COALESCE(SUM(d.cantidad * COALESCE(d.factor_conversion, pr.factor_conversion, 1)), 0) INTO v_quedan
      FROM detalle_ventas d JOIN presentaciones pr ON pr.id = d.presentacion_id
      WHERE d.venta_id = p_venta_id AND pr.producto_id = v_producto;
      SELECT COALESCE(-SUM(cantidad * edicion_signo(tipo_movimiento)), 0) - v_quedan INTO v_regresar
      FROM movimientos_inventario WHERE referencia_id = p_venta_id AND producto_id = v_producto;

      FOR v_d IN
        SELECT m.lote_id, m.ubicacion_id, -SUM(m.cantidad * edicion_signo(m.tipo_movimiento)) AS salio
        FROM movimientos_inventario m LEFT JOIN lotes l ON l.id = m.lote_id
        WHERE m.referencia_id = p_venta_id AND m.producto_id = v_producto
        GROUP BY m.lote_id, m.ubicacion_id, l.fecha_vencimiento
        HAVING SUM(m.cantidad * edicion_signo(m.tipo_movimiento)) < 0
        ORDER BY l.fecha_vencimiento DESC NULLS FIRST
      LOOP
        EXIT WHEN v_regresar <= 0;
        v_toma := LEAST(v_regresar, v_d.salio);
        PERFORM edicion_mover(v_producto, v_d.lote_id, v_d.ubicacion_id, 'AJUSTE_ENTRADA', v_toma, p_venta_id, v_texto);
        v_regresar := v_regresar - v_toma;
        v_movio := true;
      END LOOP;
    END IF;
    IF NOT v_movio THEN PERFORM edicion_anotar(v_producto, p_venta_id, v_texto); END IF;
  END LOOP;

  -- Solo cambió el encabezado: se anota en el primer producto de la venta.
  IF cardinality(v_tocados) = 0 THEN
    SELECT pr.producto_id INTO v_producto FROM detalle_ventas d JOIN presentaciones pr ON pr.id = d.presentacion_id
    WHERE d.venta_id = p_venta_id ORDER BY d.id LIMIT 1;
    PERFORM edicion_anotar(v_producto, p_venta_id, v_texto);
  END IF;

  IF v_anular THEN
    UPDATE conflictos_inventario SET estado = 'resuelto', fecha_resolucion = NOW(), resuelto_por = auth.uid(), resolucion = v_texto
    WHERE venta_id = p_venta_id AND estado <> 'resuelto';
  END IF;
END;
$$;

-- -----------------------------------------------------------------
-- 4. Compras
-- -----------------------------------------------------------------
-- p_cambios: { proveedor_id, no_comprobante, anular: true,
--              items: [{ id (detalle), cantidad, costo, numero_lote, fecha_vencimiento }] }
CREATE OR REPLACE FUNCTION editar_compra(p_compra_id UUID, p_cambios JSONB, p_pin TEXT, p_motivo TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c_bodega CONSTANT UUID := '11111111-1111-1111-1111-111111111111';
  v_autoriza TEXT := edicion_autorizar(p_pin, p_motivo);
  v_compra compras;
  v_anular BOOLEAN := COALESCE((p_cambios->>'anular')::BOOLEAN, false);
  v_proveedor UUID;
  v_prov_antes TEXT;
  v_prov_nuevo TEXT;
  v_comprobante TEXT;
  v_total DECIMAL(14,2);
  v_d RECORD;
  v_item JSONB;
  v_lote lotes;
  v_cantidad DECIMAL(12,3);
  v_costo DECIMAL;
  v_numero TEXT;
  v_vence DATE;
  v_delta DECIMAL(12,3);
  v_disponible DECIMAL(12,3);
  v_toma DECIMAL(12,3);
  v_saldo RECORD;
  v_txt TEXT[] := '{}';
  v_antes INT;
  v_texto TEXT;
  v_movs JSONB := '[]'::JSONB;
  v_mov JSONB;
  v_tocados UUID[] := '{}';
  v_movidos UUID[] := '{}';
  v_producto UUID;
BEGIN
  SELECT * INTO v_compra FROM compras WHERE id = p_compra_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La compra no existe.'; END IF;
  IF v_compra.anulada_en IS NOT NULL THEN RAISE EXCEPTION 'Esta compra ya fue anulada: no se puede editar.'; END IF;

  FOR v_d IN
    SELECT d.id, d.producto_id, d.cantidad, d.precio_costo_unitario AS costo, d.numero_lote, p.nombre
    FROM detalle_compras d JOIN productos p ON p.id = d.producto_id
    WHERE d.compra_id = p_compra_id ORDER BY d.producto_id, d.id
  LOOP
    SELECT i INTO v_item FROM jsonb_array_elements(COALESCE(p_cambios->'items', '[]'::JSONB)) i WHERE (i->>'id')::UUID = v_d.id;
    CONTINUE WHEN v_item IS NULL AND NOT v_anular;
    v_item := CASE WHEN v_anular THEN '{"cantidad": 0}'::JSONB ELSE v_item END;
    v_antes := cardinality(v_txt);

    v_cantidad := CASE WHEN v_item ? 'cantidad' THEN (v_item->>'cantidad')::DECIMAL ELSE v_d.cantidad END;
    v_costo := CASE WHEN v_item ? 'costo' THEN (v_item->>'costo')::DECIMAL ELSE v_d.costo END;
    IF v_cantidad IS NULL OR v_cantidad < 0 THEN RAISE EXCEPTION 'Falta una cantidad válida (0 o más) en "%".', v_d.nombre; END IF;
    IF v_costo IS NULL OR v_costo < 0 THEN RAISE EXCEPTION 'Falta un costo válido (0 o más) en "%".', v_d.nombre; END IF;
    v_delta := v_cantidad - v_d.cantidad;

    -- Lote de este renglón: por su número; en compras viejas que no lo
    -- guardaban, por la entrada que dejaron en el Kardex.
    SELECT l.* INTO v_lote FROM lotes l
    WHERE l.producto_id = v_d.producto_id AND (l.numero_lote = v_d.numero_lote OR (v_d.numero_lote IS NULL AND l.id IN (
      SELECT lote_id FROM movimientos_inventario
      WHERE referencia_id = p_compra_id AND producto_id = v_d.producto_id AND tipo_movimiento = 'ENTRADA_COMPRA')))
    ORDER BY l.created_at LIMIT 1 FOR UPDATE;
    IF v_lote.id IS NULL AND (v_delta <> 0 OR v_item ? 'numero_lote' OR v_item ? 'fecha_vencimiento') THEN
      RAISE EXCEPTION 'No se encontró el lote de "%" en esta compra. Corrige la existencia con un ajuste en Kardex.', v_d.nombre;
    END IF;

    IF v_item ? 'numero_lote' THEN
      v_numero := trim(COALESCE(v_item->>'numero_lote', ''));
      IF v_numero = '' THEN RAISE EXCEPTION 'Falta el número de lote de "%".', v_d.nombre; END IF;
      IF v_numero <> v_lote.numero_lote THEN
        IF EXISTS (SELECT 1 FROM lotes WHERE producto_id = v_d.producto_id AND numero_lote = v_numero AND id <> v_lote.id) THEN
          RAISE EXCEPTION 'El lote % de "%" ya existe: usa otro número.', v_numero, v_d.nombre;
        END IF;
        IF EXISTS (SELECT 1 FROM movimientos_inventario WHERE lote_id = v_lote.id AND tipo_movimiento = 'ENTRADA_COMPRA'
                   AND referencia_id IS DISTINCT FROM p_compra_id) THEN
          RAISE EXCEPTION 'El lote % de "%" también tiene entradas que no son de esta compra: no se le puede cambiar el número.', v_lote.numero_lote, v_d.nombre;
        END IF;
        UPDATE lotes SET numero_lote = v_numero WHERE id = v_lote.id;
        UPDATE detalle_compras SET numero_lote = v_numero WHERE compra_id = p_compra_id AND producto_id = v_d.producto_id
          AND (id = v_d.id OR numero_lote = v_lote.numero_lote);
        v_txt := v_txt || format('%s lote %s → %s', v_d.nombre, v_lote.numero_lote, v_numero);
      END IF;
    END IF;

    IF v_item ? 'fecha_vencimiento' THEN
      v_vence := NULLIF(v_item->>'fecha_vencimiento', '')::DATE;
      IF v_vence IS NULL THEN RAISE EXCEPTION 'Falta la fecha de vencimiento de "%".', v_d.nombre; END IF;
      IF v_vence <> v_lote.fecha_vencimiento THEN
        UPDATE lotes SET fecha_vencimiento = v_vence WHERE id = v_lote.id;
        UPDATE detalle_compras SET fecha_vencimiento = v_vence WHERE compra_id = p_compra_id AND producto_id = v_d.producto_id
          AND (id = v_d.id OR numero_lote IN (v_lote.numero_lote, v_numero));
        v_txt := v_txt || format('%s vence %s → %s', v_d.nombre, v_lote.fecha_vencimiento, v_vence);
      END IF;
    END IF;

    IF v_costo <> v_d.costo THEN
      v_txt := v_txt || format('%s costo Q%s → Q%s', v_d.nombre, round(v_d.costo, 2), round(v_costo, 2));
      -- El costo del producto solo cambia si todavía es el que puso esta compra.
      UPDATE productos_costos SET precio_costo = v_costo, actualizado_en = NOW()
      WHERE producto_id = v_d.producto_id AND precio_costo = v_d.costo;
    END IF;
    IF v_delta <> 0 THEN
      v_txt := v_txt || format('%s cantidad %s → %s', v_d.nombre, trim_scale(v_d.cantidad), trim_scale(v_cantidad));
      v_movs := v_movs || jsonb_build_object('producto', v_d.producto_id, 'lote', v_lote.id, 'delta', v_delta, 'nombre', v_d.nombre, 'numero', v_lote.numero_lote);
    END IF;

    IF cardinality(v_txt) > v_antes THEN
      UPDATE detalle_compras SET cantidad = v_cantidad, precio_costo_unitario = v_costo, subtotal = round(v_cantidad * v_costo, 2) WHERE id = v_d.id;
      IF NOT v_d.producto_id = ANY (v_tocados) THEN v_tocados := v_tocados || v_d.producto_id; END IF;
    END IF;
  END LOOP;

  v_total := v_compra.total;
  IF v_anular OR cardinality(v_tocados) > 0 THEN
    SELECT COALESCE(SUM(subtotal), 0) INTO v_total FROM detalle_compras WHERE compra_id = p_compra_id;
    v_anular := v_anular OR NOT EXISTS (SELECT 1 FROM detalle_compras WHERE compra_id = p_compra_id AND cantidad > 0);
  END IF;

  v_proveedor := CASE WHEN p_cambios ? 'proveedor_id' THEN NULLIF(p_cambios->>'proveedor_id', '')::UUID ELSE v_compra.proveedor_id END;
  v_comprobante := CASE WHEN p_cambios ? 'no_comprobante' THEN trim(COALESCE(p_cambios->>'no_comprobante', '')) ELSE v_compra.no_comprobante END;
  IF v_proveedor IS DISTINCT FROM v_compra.proveedor_id THEN
    SELECT nombre INTO v_prov_antes FROM proveedores WHERE id = v_compra.proveedor_id;
    SELECT nombre INTO v_prov_nuevo FROM proveedores WHERE id = v_proveedor;
    IF v_prov_nuevo IS NULL THEN RAISE EXCEPTION 'Falta elegir un proveedor.'; END IF;
    v_txt := v_txt || format('proveedor %s → %s', COALESCE(v_prov_antes, 'ninguno'), v_prov_nuevo);
  END IF;
  IF v_comprobante IS DISTINCT FROM v_compra.no_comprobante THEN
    IF v_comprobante = '' THEN RAISE EXCEPTION 'Falta el número de comprobante.'; END IF;
    v_txt := v_txt || format('comprobante %s → %s', COALESCE(v_compra.no_comprobante, 'S/N'), v_comprobante);
  END IF;
  IF cardinality(v_txt) = 0 AND NOT v_anular THEN RAISE EXCEPTION 'No hay ningún cambio que guardar.'; END IF;
  IF v_total <> v_compra.total THEN
    v_txt := v_txt || format('total Q%s → Q%s', round(v_compra.total, 2), v_total); END IF;

  UPDATE compras SET total = v_total, proveedor_id = v_proveedor, no_comprobante = v_comprobante,
    anulada_en = CASE WHEN v_anular THEN NOW() END
  WHERE id = p_compra_id;

  v_texto := format('Compra %s %s: %s. Motivo: %s. Autorizó: %s', COALESCE(v_compra.no_comprobante, 'S/N'),
    CASE WHEN v_anular THEN 'ANULADA' ELSE 'editada' END, array_to_string(v_txt, '; '), trim(p_motivo), v_autoriza);

  FOR v_mov IN SELECT * FROM jsonb_array_elements(v_movs) LOOP
    v_producto := (v_mov->>'producto')::UUID;
    v_delta := (v_mov->>'delta')::DECIMAL;
    PERFORM edicion_bloquear_stock(v_producto);
    IF v_delta > 0 THEN
      PERFORM edicion_mover(v_producto, (v_mov->>'lote')::UUID, c_bodega, 'AJUSTE_ENTRADA', v_delta, p_compra_id, v_texto);
    ELSE
      -- Sale del mismo lote: primero de Bodega y luego de donde se trasladó.
      v_delta := -v_delta;
      SELECT COALESCE(SUM(s.saldo), 0) INTO v_disponible FROM (
        SELECT SUM(cantidad * edicion_signo(tipo_movimiento)) AS saldo FROM movimientos_inventario
        WHERE lote_id = (v_mov->>'lote')::UUID GROUP BY ubicacion_id) s WHERE s.saldo > 0;
      IF v_disponible < v_delta THEN
        RAISE EXCEPTION 'No se puede quitar % de "%" (lote %): solo quedan % sin vender.',
          trim_scale(v_delta), v_mov->>'nombre', v_mov->>'numero', trim_scale(v_disponible);
      END IF;
      FOR v_saldo IN
        SELECT ubicacion_id, SUM(cantidad * edicion_signo(tipo_movimiento)) AS saldo FROM movimientos_inventario
        WHERE lote_id = (v_mov->>'lote')::UUID GROUP BY ubicacion_id
        HAVING SUM(cantidad * edicion_signo(tipo_movimiento)) > 0 ORDER BY (ubicacion_id = c_bodega) DESC
      LOOP
        EXIT WHEN v_delta <= 0;
        v_toma := LEAST(v_delta, v_saldo.saldo);
        PERFORM edicion_mover(v_producto, (v_mov->>'lote')::UUID, v_saldo.ubicacion_id, 'AJUSTE_SALIDA', v_toma, p_compra_id, v_texto);
        v_delta := v_delta - v_toma;
      END LOOP;
    END IF;
    v_movidos := v_movidos || v_producto;
  END LOOP;

  IF cardinality(v_tocados) = 0 THEN
    SELECT producto_id INTO v_producto FROM detalle_compras WHERE compra_id = p_compra_id ORDER BY id LIMIT 1;
    PERFORM edicion_anotar(v_producto, p_compra_id, v_texto);
  END IF;
  FOREACH v_producto IN ARRAY v_tocados LOOP
    IF NOT v_producto = ANY (v_movidos) THEN PERFORM edicion_anotar(v_producto, p_compra_id, v_texto); END IF;
  END LOOP;
END;
$$;

-- -----------------------------------------------------------------
-- 5. Permisos
-- -----------------------------------------------------------------
DO $$
DECLARE
  f RECORD;
BEGIN
  FOR f IN
    SELECT oid::regprocedure AS firma, proname FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace AND (proname LIKE 'edicion\_%' OR proname IN
      ('editar_producto', 'editar_presentacion', 'eliminar_presentacion', 'eliminar_producto', 'editar_venta', 'editar_compra'))
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.firma);
    IF f.proname NOT LIKE 'edicion\_%' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.firma);
    END IF;
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
