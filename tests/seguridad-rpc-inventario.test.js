/**
 * Suite de Seguridad: identidad y permisos en las RPC de inventario
 * (migración 36_seguridad_rpc_inventario_auth_uid.sql).
 * Ejecución: node tests/seguridad-rpc-inventario.test.js
 *
 * Aplica las migraciones REALES de supabase/ sobre Postgres en memoria
 * (PGlite) y llama a las RPC como PostgREST: rol 'authenticated' con
 * auth.uid() = usuario de la sesión, o rol 'anon' sin sesión.
 *
 * Demuestra:
 *  - LÍNEA BASE (migraciones hasta la 35): un vendedor puede hacerse pasar
 *    por admin / operar sin rol, y una compra acepta cantidades negativas.
 *  - CON LA 36: el vendedor y la sesión anónima son rechazados sin efectos
 *    parciales; el admin opera y queda como autor real aunque mande otro
 *    p_usuario_id; compras rechaza cantidades/costos inválidos y listas vacías.
 */
const { crearBase, consultarComo } = require('./helpers/pg-supabase')

let pasados = 0
let fallados = 0
let pendientes = 0

// Defecto PREEXISTENTE conocido, ajeno a la migración 36: se informa pero
// no cuenta como fallo de esta suite (ver nota en conMigracion36()).
function pendiente(condicionEsperada, mensaje, detalle) {
  if (condicionEsperada) {
    console.log(`  ✅ PASÓ (antes pendiente): ${mensaje}`)
    pasados++
  } else {
    console.warn(`  ⚠️  PENDIENTE: ${mensaje}${detalle ? ` — ${detalle}` : ''}`)
    pendientes++
  }
}

function assert(condicion, mensaje) {
  if (condicion) {
    console.log(`  ✅ PASÓ: ${mensaje}`)
    pasados++
  } else {
    console.error(`  ❌ FALLÓ: ${mensaje}`)
    fallados++
  }
}

const BODEGA = '11111111-1111-1111-1111-111111111111'
const AREA_VENTA = '22222222-2222-2222-2222-222222222222'
const ADMIN = 'aaaaaaaa-0000-4000-8000-000000000001'
const VENDEDOR = 'aaaaaaaa-0000-4000-8000-00000000000a'
const PROVEEDOR = 'bbbbbbbb-0000-4000-8000-000000000001'

const uno = async (db, sql, params = []) => (await db.query(sql, params)).rows[0]

async function intentar(fn) {
  try {
    return { ok: true, valor: await fn() }
  } catch (e) {
    return { ok: false, error: e }
  }
}

async function sembrar(db) {
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ('${ADMIN}', 'admin@x'), ('${VENDEDOR}', 'v@x');
    INSERT INTO perfiles (id, rol, nombre_completo) VALUES
      ('${ADMIN}', 'admin', 'Admin'), ('${VENDEDOR}', 'vendedor', 'Vendedor')
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol;
    INSERT INTO proveedores (id, nombre) VALUES ('${PROVEEDOR}', 'Proveedor de prueba');
  `)
}

// --- Llamadas a las RPC (parámetros nombrados, como PostgREST) ---------
const crearProducto = (db, sesion, { nombre, usuarioDeclarado, stock = 10, lote = null }) =>
  consultarComo(db, sesion, `SELECT crear_producto_completo(
      p_nombre => $1, p_unidad_base => 'unidad', p_usuario_id => $2::uuid,
      p_stock_base => $3, p_precio_costo => 5, p_precio_venta => 8,
      p_numero_lote => $4, p_fecha_vencimiento => $5::date) AS id`,
    [nombre, usuarioDeclarado, stock, lote, lote ? '2030-01-01' : null])
    .then((r) => r.rows[0].id)

const trasladar = (db, sesion, { producto, lote = null, cantidad, usuarioDeclarado }) =>
  consultarComo(db, sesion, `SELECT realizar_traslado_inventario(
      p_producto_id => $1::uuid, p_lote_id => $2::uuid,
      p_ubicacion_origen_id => $3::uuid, p_ubicacion_destino_id => $4::uuid,
      p_cantidad_base => $5, p_usuario_id => $6::uuid) AS id`,
    [producto, lote, BODEGA, AREA_VENTA, cantidad, usuarioDeclarado])
    .then((r) => r.rows[0].id)

const comprar = (db, sesion, { items, usuarioDeclarado, total = 0 }) =>
  consultarComo(db, sesion, `SELECT registrar_entrada_compra(
      p_proveedor_id => $1::uuid, p_no_comprobante => 'FAC-1', p_total => $2,
      p_usuario_id => $3::uuid, p_items => $4::jsonb) AS id`,
    [PROVEEDOR, total, usuarioDeclarado, items === undefined ? null : JSON.stringify(items)])
    .then((r) => r.rows[0].id)

// Pasar { cantidad: undefined } o { costo: undefined } OMITE esa clave del
// artículo (se comprueba con `in`, no con un valor por defecto: un default
// de JS convertiría undefined en el valor por defecto y el caso "ausente"
// nunca se probaría).
const item = (producto, opciones = {}) => {
  const it = {
    producto_id: producto,
    numero_lote: opciones.lote ?? 'L-COMPRA',
    fecha_vencimiento: '2031-01-01',
    subtotal: 20,
  }
  const cantidad = 'cantidad' in opciones ? opciones.cantidad : 5
  const costo = 'costo' in opciones ? opciones.costo : 4
  if (cantidad !== undefined) it.cantidad = cantidad
  if (costo !== undefined) it.precio_costo_unitario = costo
  return it
}

// Producto nuevo sin costo registrado (cada compra exitosa usa uno propio
// para que los resultados no dependan de compras anteriores).
async function productoSinCosto(db, nombre) {
  return (await uno(db, `INSERT INTO productos (nombre, unidad_base) VALUES ($1, 'unidad') RETURNING id`, [nombre])).id
}

// DESFASE DE ESQUEMA CONOCIDO (no se tapa aquí): la versión de producción
// de registrar_entrada_compra —base de la migración 36— inserta
// detalle_compras.numero_lote y fecha_vencimiento, columnas que el esquema
// local del repo (07) todavía no tiene. Hasta alinear el esquema local con
// el real (cambio aparte), la RUTA EXITOSA de compra no puede ejecutarse en
// local y se informa como PENDIENTE. Los rechazos (rol, sesión, validación
// de artículos) ocurren antes de tocar detalle_compras y sí se prueban.
const esDesfaseDetalleCompras = (r) => !r.ok &&
  /column "(numero_lote|fecha_vencimiento)" of relation "detalle_compras" does not exist/i.test(r.error.message)

// Foto de todo lo que una RPC de inventario podría modificar.
async function foto(db, producto) {
  return JSON.stringify(await uno(db, `SELECT
      (SELECT COUNT(*) FROM productos)::int AS productos,
      (SELECT COUNT(*) FROM lotes)::int AS lotes,
      (SELECT COUNT(*) FROM movimientos_inventario)::int AS movimientos,
      (SELECT COUNT(*) FROM compras)::int AS compras,
      (SELECT COUNT(*) FROM detalle_compras)::int AS detalle,
      (SELECT stock_base::float FROM productos WHERE id = $1) AS stock_base,
      (SELECT precio_costo::float FROM productos_costos WHERE producto_id = $1) AS costo`, [producto]))
}

const esPermisoDenegado = (r) => !r.ok && /permission denied/i.test(r.error.message)
const esSoloAdmin = (r) => !r.ok && /Solo un administrador/i.test(r.error.message)

// =====================================================================
async function lineaBaseAntesDe36() {
  console.log('\n🧪 LÍNEA BASE (migraciones hasta la 35): documenta el fallo actual')
  const db = await crearBase({ hasta: 35 })
  await sembrar(db)
  const prod = await crearProducto(db, ADMIN, { nombre: 'Base', usuarioDeclarado: ADMIN, stock: 10 })

  const r1 = await intentar(() => crearProducto(db, VENDEDOR, { nombre: 'Falso', usuarioDeclarado: ADMIN }))
  assert(r1.ok, 'Antes de la 36: un vendedor que declara el uuid del admin SÍ crea productos (vulnerable)')

  const r2 = await intentar(() => trasladar(db, VENDEDOR, { producto: prod, cantidad: 1, usuarioDeclarado: ADMIN }))
  assert(r2.ok, 'Antes de la 36: un vendedor SÍ puede trasladar inventario (vulnerable)')

  // Nota: aquí corre la versión del REPO (07). La de producción tiene la misma
  // ausencia de rol y de validaciones (verificado con pg_get_functiondef).
  const prodC1 = await productoSinCosto(db, 'Base compra vendedor')
  const r3 = await intentar(() => comprar(db, VENDEDOR, { items: [item(prodC1)], usuarioDeclarado: ADMIN }))
  assert(r3.ok, 'Antes de la 36: un vendedor SÍ puede registrar compras (vulnerable)')

  const prodC2 = await productoSinCosto(db, 'Base compra negativa')
  const r4 = await intentar(() => comprar(db, ADMIN, { items: [item(prodC2, { cantidad: -3, lote: 'L-NEG' })], usuarioDeclarado: ADMIN }))
  assert(r4.ok, 'Antes de la 36: una compra con cantidad negativa SÍ se acepta (vulnerable)')
}

// =====================================================================
async function conMigracion36() {
  const db = await crearBase()
  await sembrar(db)
  const prod = await crearProducto(db, ADMIN, { nombre: 'Producto admin', usuarioDeclarado: ADMIN, stock: 20, lote: 'L-1' })
  const lote = (await uno(db, `SELECT id FROM lotes WHERE producto_id = $1`, [prod])).id

  // ------------------------------------------------------------------
  console.log('\n🧪 crear_producto_completo')
  let antes = await foto(db, prod)
  let r = await intentar(() => crearProducto(db, VENDEDOR, { nombre: 'Suplantado', usuarioDeclarado: ADMIN }))
  assert(esSoloAdmin(r), 'Vendedor que declara el uuid del admin es rechazado')
  assert(await foto(db, prod) === antes, 'El rechazo no crea producto, lote, costo, presentación ni movimiento')

  r = await intentar(() => crearProducto(db, VENDEDOR, { nombre: 'Propio', usuarioDeclarado: VENDEDOR }))
  assert(esSoloAdmin(r), 'Vendedor con su propio uuid es rechazado')

  r = await intentar(() => crearProducto(db, null, { nombre: 'Anon', usuarioDeclarado: ADMIN }))
  assert(esPermisoDenegado(r), 'Sin sesión (anon) no puede ejecutar la función')

  r = await intentar(() => crearProducto(db, ADMIN, { nombre: 'Admin real', usuarioDeclarado: VENDEDOR, stock: 7 }))
  assert(r.ok, 'Admin autenticado SÍ registra el producto (aunque declare otro usuario)')
  if (r.ok) {
    const mov = await uno(db, `SELECT usuario_id FROM movimientos_inventario WHERE producto_id = $1`, [r.valor])
    assert(mov && mov.usuario_id === ADMIN, 'El autor del movimiento es la sesión (admin), no el p_usuario_id declarado')
  }

  // ------------------------------------------------------------------
  console.log('\n🧪 realizar_traslado_inventario')
  antes = await foto(db, prod)
  r = await intentar(() => trasladar(db, VENDEDOR, { producto: prod, lote, cantidad: 5, usuarioDeclarado: ADMIN }))
  assert(esSoloAdmin(r), 'Vendedor que declara el uuid del admin no puede trasladar')
  assert(await foto(db, prod) === antes, 'El rechazo no deja movimientos ni cambia stock')

  r = await intentar(() => trasladar(db, null, { producto: prod, lote, cantidad: 5, usuarioDeclarado: ADMIN }))
  assert(esPermisoDenegado(r), 'Sin sesión (anon) no puede trasladar')

  r = await intentar(() => trasladar(db, ADMIN, { producto: prod, lote, cantidad: 5, usuarioDeclarado: VENDEDOR }))
  assert(r.ok, 'Admin autenticado SÍ traslada')
  if (r.ok) {
    const movs = (await db.query(`SELECT tipo_movimiento, usuario_id, ubicacion_id FROM movimientos_inventario WHERE traslado_id = $1`, [r.valor])).rows
    assert(movs.length === 2 && movs.every((m) => m.usuario_id === ADMIN), 'Salida y entrada del traslado quedan a nombre de la sesión (admin)')
    const area = await uno(db, `SELECT COALESCE(SUM(stock_actual),0)::float AS s FROM v_stock_lotes_ubicacion WHERE producto_id = $1 AND ubicacion_id = '${AREA_VENTA}'`, [prod])
    assert(area.s === 5, 'El stock trasladado llega al Área de Venta (5)')
  }

  // ------------------------------------------------------------------
  console.log('\n🧪 registrar_entrada_compra: permisos')
  antes = await foto(db, prod)
  r = await intentar(() => comprar(db, VENDEDOR, { items: [item(prod)], usuarioDeclarado: ADMIN }))
  assert(esSoloAdmin(r), 'Vendedor que declara el uuid del admin no puede registrar compras')
  assert(await foto(db, prod) === antes, 'El rechazo no crea compra, lote ni movimiento, ni cambia stock o costo')

  r = await intentar(() => comprar(db, null, { items: [item(prod)], usuarioDeclarado: ADMIN }))
  assert(esPermisoDenegado(r), 'Sin sesión (anon) no puede registrar compras')

  // Ruta exitosa: solo verificable cuando el esquema local tenga las columnas
  // reales de detalle_compras (ver esDesfaseDetalleCompras).
  const prodCompra = await productoSinCosto(db, 'Producto compra admin')
  r = await intentar(() => comprar(db, ADMIN, { items: [item(prodCompra, { cantidad: 5, costo: 4 })], usuarioDeclarado: VENDEDOR, total: 20 }))
  if (esDesfaseDetalleCompras(r)) {
    pendiente(false, 'Admin autenticado registra la compra (autor = sesión, entrada en Bodega, stock + 5)',
      'el esquema local no tiene detalle_compras.numero_lote/fecha_vencimiento de producción')
  } else {
    assert(r.ok, 'Admin autenticado SÍ registra la compra')
    if (r.ok) {
      const c = await uno(db, `SELECT usuario_id FROM compras WHERE id = $1`, [r.valor])
      const m = await uno(db, `SELECT usuario_id, ubicacion_id, observaciones FROM movimientos_inventario WHERE referencia_id = $1`, [r.valor])
      assert(c.usuario_id === ADMIN && m.usuario_id === ADMIN, 'Compra y movimiento quedan a nombre de la sesión (admin)')
      assert(m.ubicacion_id === BODEGA, 'La entrada de compra sigue llegando a Bodega Central')
      assert(m.observaciones === 'Entrada por compra comprobante: FAC-1', 'El Kardex conserva la observación de producción')
      const p = await uno(db, `SELECT stock_base::float AS s FROM productos WHERE id = $1`, [prodCompra])
      assert(p.s === 5, 'El stock del producto sube con la compra (0 + 5)')
    }
  }

  // Reposición de un producto que ya tiene costo (cualquiera creado desde el
  // alta): producción actualiza el costo con ON CONFLICT ... actualizado_en.
  r = await intentar(() => comprar(db, ADMIN, { items: [item(prod, { lote: 'L-REPOSICION', costo: 6 })], usuarioDeclarado: ADMIN }))
  if (esDesfaseDetalleCompras(r)) {
    pendiente(false, 'Compra de reposición de un producto con costo (ON CONFLICT actualiza el costo a 6)',
      'el esquema local no tiene detalle_compras.numero_lote/fecha_vencimiento de producción')
  } else {
    assert(r.ok, 'Compra de reposición de un producto con costo')
    if (r.ok) {
      const costo = await uno(db, `SELECT precio_costo::float AS c FROM productos_costos WHERE producto_id = $1`, [prod])
      assert(costo.c === 6, 'El costo se actualiza con el de la reposición (6)')
    }
  }

  // ------------------------------------------------------------------
  console.log('\n🧪 registrar_entrada_compra: validación de artículos (admin)')
  const invalidos = [
    ['lista vacía', []],
    ['lista nula', undefined],
    ['no es una lista', { producto_id: prod }],
    ['cantidad 0', [item(prod, { cantidad: 0 })]],
    ['cantidad negativa', [item(prod, { cantidad: -2 })]],
    ['cantidad ausente (nula)', [item(prod, { cantidad: undefined })]],
    ['costo negativo', [item(prod, { costo: -1 })]],
    ['costo ausente (nulo)', [item(prod, { costo: undefined })]],
    ['segundo artículo inválido tras uno válido', [item(prod, { lote: 'L-OK' }), item(prod, { cantidad: -1, lote: 'L-MAL' })]],
  ]
  // El rechazo debe venir de la VALIDACIÓN de la 36 (antes de escribir), no
  // de otro error: así la prueba no depende del desfase de detalle_compras.
  const esRechazoDeValidacion = (res) => !res.ok &&
    /al menos un artículo|la cantidad debe ser mayor a 0|costo unitario es obligatorio/i.test(res.error.message)
  for (const [caso, items] of invalidos) {
    antes = await foto(db, prod)
    r = await intentar(() => comprar(db, ADMIN, { items, usuarioDeclarado: ADMIN }))
    assert(esRechazoDeValidacion(r), `Rechaza por validación: ${caso}`)
    assert(await foto(db, prod) === antes, `Sin escrituras parciales: ${caso}`)
  }

  const prodBonificado = await productoSinCosto(db, 'Producto bonificado')
  r = await intentar(() => comprar(db, ADMIN, { items: [item(prodBonificado, { costo: 0, lote: 'L-DONADO' })], usuarioDeclarado: ADMIN }))
  if (esDesfaseDetalleCompras(r)) {
    // Llegó a escribir el detalle: costo 0 superó la validación de la 36.
    pendiente(false, 'Acepta costo 0 (no negativo): pasa la validación, pero la compra completa no puede verificarse',
      'el esquema local no tiene detalle_compras.numero_lote/fecha_vencimiento de producción')
  } else {
    assert(r.ok, 'Acepta costo 0 (no negativo), p. ej. mercadería bonificada')
  }
}

;(async () => {
  console.log('🔐 Seguridad de RPC de inventario (migración 36)')
  try {
    await lineaBaseAntesDe36()
    await conMigracion36()
  } catch (e) {
    console.error('Error inesperado en la suite:', e)
    fallados++
  }
  console.log(`\nResultado: ${pasados} pasaron, ${fallados} fallaron, ${pendientes} pendiente(s)`)
  if (pendientes > 0) {
    console.log('PENDIENTES: ruta exitosa de registrar_entrada_compra sin verificar en local hasta alinear')
    console.log('el esquema de detalle_compras con producción. NO interpretar esta suite como verificación completa.')
  }
  process.exit(fallados > 0 ? 1 : 0)
})()
