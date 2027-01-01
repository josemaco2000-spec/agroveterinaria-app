/**
 * Migración 40 (servidor): editar y dar de baja con PIN y motivo.
 * Ejecución: node tests/edicion-rpc.test.js
 * Aplica las migraciones reales sobre Postgres en memoria (PGlite).
 */
const { crearBase, consultarComo } = require('./helpers/pg-supabase')

let fallados = 0
function assert(ok, mensaje, extra) {
  console.log(`  ${ok ? '✅ PASÓ' : '❌ FALLÓ'}: ${mensaje}${ok || extra === undefined ? '' : ' → ' + JSON.stringify(extra)}`)
  if (!ok) fallados++
}
const BODEGA = '11111111-1111-1111-1111-111111111111'
const AREA = '22222222-2222-2222-2222-222222222222'
const ADMIN = 'aaaaaaaa-0000-4000-8000-000000000001'
const CAJERO = 'aaaaaaaa-0000-4000-8000-00000000000a'
const PIN = '4321'
const MOTIVO = 'Error al digitar la factura'
const uuid = () => crypto.randomUUID()

;(async () => {
  const db = await crearBase()
  const filas = async (sql, p = []) => (await db.query(sql, p)).rows
  const uno = async (sql, p = []) => (await filas(sql, p))[0]
  const rpc = (quien, sql, p) => consultarComo(db, quien, sql, p).then((r) => ({ ok: true, r }), (e) => ({ ok: false, msg: e.message }))
  const editar = (fn, id, cambios, pin = PIN, motivo = MOTIVO, quien = ADMIN) =>
    rpc(quien, `SELECT ${fn}($1, $2::jsonb, $3, $4)`, [id, JSON.stringify(cambios), pin, motivo])
  const eliminar = (fn, id, pin = PIN, motivo = MOTIVO, quien = ADMIN) => rpc(quien, `SELECT ${fn}($1, $2, $3)`, [id, pin, motivo])
  const kardex = (producto) => filas(`SELECT tipo_movimiento t, cantidad::float c, observaciones o, lote_id, ubicacion_id u, usuario_id FROM movimientos_inventario WHERE producto_id = $1 AND observaciones LIKE '%Motivo:%' ORDER BY created_at, id`, [producto])
  const contar = async () => (await uno('SELECT count(*)::int n FROM movimientos_inventario')).n
  // Las tres cuentas de existencias deben coincidir siempre.
  const stock = async (producto) => {
    const r = await uno(`SELECT stock_base::float total,
      (SELECT COALESCE(SUM(stock_actual), 0)::float FROM v_stock_lotes_ubicacion WHERE producto_id = $1) kardex,
      (SELECT COALESCE(SUM(stock_actual), 0)::float FROM v_stock_lotes_ubicacion WHERE producto_id = $1 AND ubicacion_id = '${AREA}') area,
      (SELECT COALESCE(SUM(stock_actual), 0)::float FROM lotes WHERE producto_id = $1) lotes
      FROM productos WHERE id = $1`, [producto])
    return { ...r, cuadra: r.total === r.kardex && r.kardex === r.lotes }
  }

  await db.exec(`INSERT INTO auth.users (id, email) VALUES ('${ADMIN}', 'a@x'), ('${CAJERO}', 'c@x');
    INSERT INTO perfiles (id, rol, nombre_completo, pin_autorizacion) VALUES ('${ADMIN}', 'admin', 'Doña Ana', '${PIN}'), ('${CAJERO}', 'vendedor', 'Caja', '1111')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, nombre_completo = EXCLUDED.nombre_completo, pin_autorizacion = EXCLUDED.pin_autorizacion;`)
  const [prov1, prov2, cli1, cli2] = [uuid(), uuid(), uuid(), uuid()]
  await db.query(`INSERT INTO proveedores (id, nombre) VALUES ($1, 'Prov Uno'), ($2, 'Prov Dos')`, [prov1, prov2])
  await db.query(`INSERT INTO clientes (id, nombre, limite_credito) VALUES ($1, 'Cliente Uno', 1000), ($2, 'Cliente Dos', 50)`, [cli1, cli2])

  const producto = async (nombre, { l1 = 5, l2 = 10, precio = 10, codigo = null } = {}) => {
    const p = { id: uuid(), pres: uuid(), caja: uuid(), l1: uuid(), l2: uuid() }
    await db.query(`INSERT INTO productos (id, nombre, unidad_base, stock_base, codigo_barras, categoria) VALUES ($1, $2, 'unidad', $3, $4, 'General')`, [p.id, nombre, l1 + l2, codigo])
    await db.query(`INSERT INTO presentaciones (id, producto_id, nombre_presentacion, factor_conversion, precio_venta) VALUES ($1, $3, 'Unidad', 1, $4), ($2, $3, 'Caja', 2, $5)`, [p.pres, p.caja, p.id, precio, precio * 2])
    await db.query(`INSERT INTO productos_costos (producto_id, precio_costo) VALUES ($1, 4)`, [p.id])
    await db.query(`INSERT INTO lotes (id, producto_id, numero_lote, fecha_vencimiento, stock_inicial, stock_actual) VALUES ($1, $3, 'L1', '2028-01-01', $4, $4), ($2, $3, 'L2', '2029-01-01', $5, $5)`, [p.l1, p.l2, p.id, l1, l2])
    await db.query(`INSERT INTO movimientos_inventario (producto_id, lote_id, ubicacion_id, tipo_movimiento, cantidad) VALUES ($1, $2, '${AREA}', 'ENTRADA_COMPRA', $4), ($1, $3, '${AREA}', 'ENTRADA_COMPRA', $5)`, [p.id, p.l1, p.l2, l1, l2])
    return p
  }
  const vender = async (items, { cliente = null, pago = 'EFECTIVO', origen = 'online' } = {}) => {
    const r = await rpc(CAJERO, `SELECT registrar_venta_pos(p_items => $1::jsonb, p_cliente_id => $2::uuid, p_tipo_pago => $3, p_local_id => $4::uuid, p_origen => $5) id`,
      [JSON.stringify(items.map(([presentacion_id, cantidad, precio_venta]) => ({ presentacion_id, cantidad, precio_venta }))), cliente, pago, uuid(), origen])
    if (!r.ok) throw new Error(r.msg)
    const id = r.r.rows[0].id
    return { id, det: await filas('SELECT id, presentacion_id FROM detalle_ventas WHERE venta_id = $1', [id]) }
  }
  const lineaDe = (v, pres) => v.det.find((d) => d.presentacion_id === pres).id
  const verVenta = (id) => uno('SELECT total::float, tipo_pago, cliente_id, anulada_en FROM ventas WHERE id = $1', [id])
  const saldo = async (id) => (await uno('SELECT saldo_actual::float s FROM clientes WHERE id = $1', [id])).s

  console.log('\n[1] Condiciones: sin ellas no se guarda nada')
  {
    const p = await producto('Zinc')
    const antes = await contar()
    const casos = [
      ['sin PIN ni motivo', () => editar('editar_producto', p.id, { nombre: 'X' }, '', ''), /motivo del cambio.*y el PIN/],
      ['motivo corto', () => editar('editar_producto', p.id, { nombre: 'X' }, PIN, 'error   '), /Falta: el motivo/],
      ['PIN incorrecto', () => editar('editar_producto', p.id, { nombre: 'X' }, '9999'), /PIN de autorización correcto/],
      ['PIN de un cajero', () => editar('editar_producto', p.id, { nombre: 'X' }, '1111'), /PIN de autorización correcto/],
      ['sesión de cajero con PIN bueno', () => editar('editar_producto', p.id, { nombre: 'X' }, PIN, MOTIVO, CAJERO), /Solo un administrador/],
      ['sin sesión', () => editar('editar_producto', p.id, { nombre: 'X' }, PIN, MOTIVO, null), /permission denied/],
      ['sin cambios', () => editar('editar_producto', p.id, { nombre: 'Zinc' }), /No hay ningún cambio/],
      ['nombre vacío', () => editar('editar_producto', p.id, { nombre: '  ' }), /Falta el nombre/],
      ['función interna', () => rpc(ADMIN, `SELECT edicion_mover($1, NULL, '${AREA}', 'AJUSTE_ENTRADA', 5, NULL, 'x')`, [p.id]), /permission denied/],
      ['eliminar sin motivo', () => eliminar('eliminar_producto', p.id, PIN, ''), /Falta: el motivo/],
    ]
    for (const [nombre, llamar, patron] of casos) {
      const r = await llamar()
      assert(!r.ok && patron.test(r.msg), `Rechaza: ${nombre}`, r)
    }
    assert((await uno('SELECT nombre FROM productos WHERE id = $1', [p.id])).nombre === 'Zinc' && await contar() === antes, 'Ningún rechazo dejó cambios ni filas en el Kardex')
  }

  console.log('\n[2] Producto y presentaciones')
  {
    const p = await producto('Hierro', { codigo: '750' })
    const r = await editar('editar_producto', p.id, { nombre: 'Hierro 12%', precio_costo: 5.5, categoria: 'Vacunas', es_afecto_iva: false })
    const e = await uno('SELECT p.nombre, p.categoria, p.es_afecto_iva i, c.precio_costo::float c FROM productos p JOIN productos_costos c ON c.producto_id = p.id WHERE p.id = $1', [p.id])
    assert(r.ok && e.nombre === 'Hierro 12%' && e.c === 5.5 && e.categoria === 'Vacunas' && e.i === false, 'Edita los datos y el costo', [r, e])
    const k = (await kardex(p.id))[0]
    assert(k.t === 'EDICION' && k.c === 0 && /"Hierro" → "Hierro 12%"/.test(k.o) && /costo Q4.00 → Q5.50/.test(k.o) && k.o.includes(MOTIVO) && /Autorizó: Doña Ana/.test(k.o) && k.usuario_id === ADMIN, 'El Kardex dice qué cambió, por qué y quién autorizó', k)
    const q = await producto('Otro')
    assert(/ya lo usa "Hierro 12%"/.test((await editar('editar_producto', q.id, { codigo_barras: '750' })).msg), 'Avisa si el código ya es de otro producto')

    assert((await editar('editar_presentacion', p.pres, { precio: 12.5 })).ok && (await uno('SELECT precio_venta::float v FROM presentaciones WHERE id = $1', [p.pres])).v === 12.5, 'Edita el precio de una presentación')
    assert(/factor de conversión mayor a 0/.test((await editar('editar_presentacion', p.pres, { factor: 0 })).msg), 'Factor 0: dice qué falta')
    const v = await vender([[p.caja, 1, 20]])
    assert((await eliminar('eliminar_presentacion', p.caja)).ok, 'Elimina una presentación que ya tiene ventas')
    assert((await uno('SELECT nombre_presentacion n FROM detalle_ventas d JOIN presentaciones pr ON pr.id = d.presentacion_id WHERE venta_id = $1', [v.id])).n === 'Caja', 'La venta vieja conserva su nombre')
    assert(!(await eliminar('eliminar_presentacion', p.caja)).ok, 'No se elimina dos veces')

    assert((await eliminar('eliminar_producto', p.id)).ok, 'Elimina un producto con ventas y existencias')
    const b = await uno('SELECT activo, codigo_barras, (SELECT bool_or(usable_en_venta) FROM presentaciones WHERE producto_id = p.id) u FROM productos p WHERE id = $1', [p.id])
    const s = await stock(p.id)
    assert(b.activo === false && b.u === false && b.codigo_barras === null && s.total === 0 && s.cuadra, 'Queda de baja, sin existencias y con el código libre', [b, s])
    const salidas = (await kardex(p.id)).filter((m) => m.t === 'AJUSTE_SALIDA')
    assert(salidas.reduce((t, m) => t + m.c, 0) === 13 && salidas.every((m) => m.o.includes(MOTIVO)), 'Las 13 unidades que quedaban salen del Kardex con el motivo', salidas)
  }

  console.log('\n[3] Ventas')
  {
    const p = await producto('Suero')
    const v = await vender([[p.pres, 7, 10]]) // L1: 5, L2: 2
    const linea = lineaDe(v, p.pres)
    assert((await editar('editar_venta', v.id, { items: [{ id: linea, cantidad: 4 }] })).ok, 'Baja la cantidad de 7 a 4')
    let s = await stock(p.id)
    assert((await verVenta(v.id)).total === 40 && s.total === 11 && s.cuadra, 'Total Q40 y regresan 3 unidades', s)
    const vuelta = (await kardex(p.id)).filter((m) => m.t === 'AJUSTE_ENTRADA')
    assert(vuelta.length === 2 && vuelta.find((m) => m.lote_id === p.l2).c === 2 && vuelta.find((m) => m.lote_id === p.l1).c === 1, 'Regresan a los mismos lotes de donde salieron', vuelta)
    assert((await editar('editar_venta', v.id, { items: [{ id: linea, cantidad: 6, precio: 9 }] })).ok, 'Sube a 6 y cambia el precio a Q9')
    s = await stock(p.id)
    assert((await verVenta(v.id)).total === 54 && s.total === 9 && s.cuadra, 'Total Q54 y salen 2 más', s)
    assert((await kardex(p.id)).some((m) => m.t === 'SALIDA_VENTA' && /cantidad 4 → 6/.test(m.o)), 'La salida extra lleva el motivo')
    const mucho = await editar('editar_venta', v.id, { items: [{ id: linea, cantidad: 100 }] })
    assert(/Stock insuficiente/.test(mucho.msg) && (await verVenta(v.id)).total === 54 && (await stock(p.id)).total === 9, 'Si no alcanza el stock no cambia nada', mucho)
    assert(/cantidad válida/.test((await editar('editar_venta', v.id, { items: [{ id: linea, cantidad: -1 }] })).msg), 'Cantidad negativa: dice qué falta')
    assert(/Falta el cliente/.test((await editar('editar_venta', v.id, { tipo_pago: 'CREDITO' })).msg), 'Crédito sin cliente: dice qué falta')

    assert((await editar('editar_venta', v.id, { tipo_pago: 'CREDITO', cliente_id: cli1 })).ok && await saldo(cli1) === 54, 'Pasa a crédito: se carga al saldo del cliente')
    assert((await kardex(p.id)).some((m) => m.t === 'EDICION' && /cliente Consumidor Final → Cliente Uno/.test(m.o)), 'El cambio de cliente queda en el Kardex')
    assert(/Límite de crédito excedido/.test((await editar('editar_venta', v.id, { cliente_id: cli2 })).msg) && await saldo(cli1) === 54 && await saldo(cli2) === 0, 'Respeta el límite del otro cliente')
    assert((await editar('editar_venta', v.id, { items: [{ id: linea, cantidad: 5 }] })).ok && await saldo(cli1) === 45 && await saldo(cli2) === 0, 'Al bajar la venta baja el saldo')
    assert((await editar('editar_venta', v.id, { anular: true })).ok, 'Anula la venta')
    s = await stock(p.id)
    const a = await verVenta(v.id)
    assert(a.total === 0 && a.anulada_en && s.total === 15 && s.cuadra && await saldo(cli1) === 0, 'Anulada: todo el producto regresa y el saldo queda en 0', [a, s])
    assert(/ya fue anulada/.test((await editar('editar_venta', v.id, { anular: true })).msg), 'No se anula dos veces')

    const d = await vender([[p.pres, 3, 10], [p.caja, 1, 20]])
    assert((await editar('editar_venta', d.id, { items: [{ id: lineaDe(d, p.pres), cantidad: 0 }] })).ok, 'Quita un renglón y deja el otro')
    s = await stock(p.id)
    const vd = await verVenta(d.id)
    assert(vd.total === 20 && !vd.anulada_en && s.total === 13 && s.cuadra, 'Queda solo la caja (2 unidades)', [vd, s])

    // Venta sin internet con faltante: pidió 20, solo había 13.
    const f = await vender([[p.pres, 20, 10]], { origen: 'offline' })
    assert((await stock(p.id)).total === 0, 'Venta sin internet con faltante: descontó lo que había')
    await editar('editar_venta', f.id, { items: [{ id: lineaDe(f, p.pres), cantidad: 15 }] })
    assert((await stock(p.id)).total === 0, 'Bajar a 15 no regresa unidades que nunca salieron')
    await editar('editar_venta', f.id, { anular: true })
    s = await stock(p.id)
    assert(s.total === 13 && s.cuadra && (await uno('SELECT estado FROM conflictos_inventario WHERE venta_id = $1', [f.id])).estado === 'resuelto', 'Anularla regresa solo las 13 y cierra el faltante', s)
  }

  console.log('\n[4] Compras')
  {
    const p = await producto('Melaza', { l1: 0, l2: 0 })
    const comprar = async (comprobante, lote, cantidad, costo) => {
      const r = await rpc(ADMIN, `SELECT registrar_entrada_compra($1, $2, $3, $4, $5::jsonb) id`, [prov1, comprobante, cantidad * costo, ADMIN,
        JSON.stringify([{ producto_id: p.id, numero_lote: lote, fecha_vencimiento: '2028-05-05', cantidad, precio_costo_unitario: costo, subtotal: cantidad * costo }])])
      if (!r.ok) throw new Error(r.msg)
      const id = r.r.rows[0].id
      return { id, det: (await uno('SELECT id FROM detalle_compras WHERE compra_id = $1', [id])).id }
    }
    const costo = async () => (await uno('SELECT precio_costo::float c FROM productos_costos WHERE producto_id = $1', [p.id])).c
    const c = await comprar('F-1', 'M1', 20, 6)
    assert((await editar('editar_compra', c.id, { no_comprobante: 'F-100', proveedor_id: prov2, items: [{ id: c.det, cantidad: 12, costo: 7, numero_lote: 'M1-B', fecha_vencimiento: '2028-06-06' }] })).ok, 'Corrige proveedor, comprobante, cantidad, costo, lote y vencimiento')
    const e = await uno(`SELECT c.total::float t, c.no_comprobante n, c.proveedor_id pr, d.cantidad::float q, d.numero_lote l, to_char(l.fecha_vencimiento, 'YYYY-MM-DD') v
      FROM compras c JOIN detalle_compras d ON d.compra_id = c.id JOIN lotes l ON l.numero_lote = d.numero_lote AND l.producto_id = d.producto_id WHERE c.id = $1`, [c.id])
    let s = await stock(p.id)
    assert(e.t === 84 && e.n === 'F-100' && e.pr === prov2 && e.q === 12 && e.l === 'M1-B' && e.v === '2028-06-06' && s.total === 12 && s.cuadra, 'Compra, lote y existencias quedan corregidos', [e, s])
    assert(await costo() === 7, 'El costo del producto también se corrige')
    const k = (await kardex(p.id)).at(-1)
    assert(k.t === 'AJUSTE_SALIDA' && k.c === 8 && k.u === BODEGA && /cantidad 20 → 12/.test(k.o) && k.o.includes(MOTIVO), 'El Kardex registra la salida de 8 con el motivo', k)

    const c2 = await comprar('F-2', 'M2', 5, 9)
    assert((await editar('editar_compra', c.id, { items: [{ id: c.det, costo: 6.5 }] })).ok && await costo() === 9, 'Corregir una compra vieja no pisa el costo de una más nueva')
    assert(/ya existe/.test((await editar('editar_compra', c2.id, { items: [{ id: c2.det, numero_lote: 'M1-B' }] })).msg), 'No permite repetir un número de lote')
    assert(/Falta el número de comprobante/.test((await editar('editar_compra', c2.id, { no_comprobante: ' ' })).msg), 'Comprobante vacío: dice qué falta')

    const l = (await uno(`SELECT id FROM lotes WHERE numero_lote = 'M1-B'`)).id
    await rpc(ADMIN, `SELECT realizar_traslado_inventario($1, $2, '${BODEGA}', '${AREA}', 10, $3)`, [p.id, l, ADMIN])
    await vender([[p.pres, 4, 10]])
    const r = await editar('editar_compra', c.id, { anular: true })
    assert(/solo quedan 8 sin vender/.test(r.msg) && (await stock(p.id)).total === 13, 'No anula una compra que ya se vendió en parte, y dice cuánto queda', r)
    assert((await editar('editar_compra', c.id, { items: [{ id: c.det, cantidad: 4 }] })).ok, 'Sí permite bajar hasta lo vendido (Bodega y luego Área de Venta)')
    s = await stock(p.id)
    assert(s.total === 5 && s.area === 0 && s.cuadra, 'Las existencias cuadran', s)
    assert((await editar('editar_compra', c2.id, { anular: true })).ok && (await stock(p.id)).total === 0, 'Anula una compra sin vender')
    assert((await uno('SELECT total::float t, anulada_en a FROM compras WHERE id = $1', [c2.id])).t === 0, 'La compra anulada queda en Q0')
  }

  await db.close()
  console.log(fallados ? `\n❌ ${fallados} prueba(s) fallaron` : '\n✅ Todo pasó')
  process.exit(fallados ? 1 : 0)
})().catch((e) => { console.error('❌', e); process.exit(1) })
