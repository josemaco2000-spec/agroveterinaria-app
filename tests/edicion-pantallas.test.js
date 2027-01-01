/**
 * Pruebas E2E: centavos en el cierre del vendedor, y edición/eliminación de
 * productos, ventas y compras con PIN y motivo. Supabase se reemplaza por uno
 * falso cuyos datos sobreviven a recargar la página.
 * Ejecución: node tests/edicion-pantallas.test.js
 */
const http = require('http')
const fs = require('fs')
const path = require('path')
const { chromium } = require('playwright')

const SRC = path.join(__dirname, '..', 'src')
const CAPTURAS = process.env.CAPTURAS // opcional: carpeta donde guardar imágenes
let fallados = 0
function assert(ok, mensaje, extra) {
  console.log(`  ${ok ? '✅ PASÓ' : '❌ FALLÓ'}: ${mensaje}${ok || extra === undefined ? '' : ' → ' + JSON.stringify(extra)}`)
  if (!ok) fallados++
}

const SUPABASE_FALSO = `
const INICIAL = {
  productos: [
    { id: 'p1', nombre: 'Zinc', unidad_base: 'ml', stock_base: 20, categoria: 'Vacunas', codigo_barras: '750', es_afecto_iva: true, activo: true, productos_costos: [{ precio_costo: 4 }] },
    { id: 'p2', nombre: 'Hierro', unidad_base: 'unidad', stock_base: 0, categoria: 'Vacunas', activo: true, productos_costos: [] }],
  presentaciones: [{ id: 'a', producto_id: 'p1', nombre_presentacion: 'Frasco', factor_conversion: 1, precio_venta: 75, usable_en_venta: true },
    { id: 'b', producto_id: 'p2', nombre_presentacion: 'Unidad', factor_conversion: 1, precio_venta: 9, usable_en_venta: true }],
  ventas: [{ id: 'venta-0001', total: 150, estado_factura: 'pendiente', fecha_venta: '2026-12-01T10:00:00Z', tipo_pago: 'EFECTIVO', cliente_id: null },
    { id: 'venta-0002', total: 9, estado_factura: 'facturada_manual', numero_factura_fisica: 'A-1', fecha_venta: '2026-12-01T10:00:00Z', tipo_pago: 'EFECTIVO', cliente_id: null }],
  detalle_ventas: [{ id: 'd1', venta_id: 'venta-0001', cantidad: 2, subtotal: 150, presentaciones: { nombre_presentacion: 'Frasco', productos: { nombre: 'Zinc' } } },
    { id: 'd2', venta_id: 'venta-0002', cantidad: 1, subtotal: 9, presentaciones: { nombre_presentacion: 'Unidad', productos: { nombre: 'Hierro' } } }],
  clientes: [{ id: 'c1', nombre: 'Juan Pérez', nit: '123' }],
  proveedores: [{ id: 'prov1', nombre: 'Prov Uno' }, { id: 'prov2', nombre: 'Prov Dos' }],
  compras: [{ id: 'k1', proveedor_id: 'prov1', no_comprobante: 'F-1', total: 80, created_at: '2026-12-01T10:00:00Z', proveedores: { nombre: 'Prov Uno' } }],
  detalle_compras: [{ id: 'dk1', compra_id: 'k1', producto_id: 'p1', cantidad: 20, precio_costo_unitario: 4, subtotal: 80, numero_lote: 'L-1', fecha_vencimiento: '2028-01-01', productos: { nombre: 'Zinc', unidad_base: 'ml' } }],
  movimientos_inventario: [], lotes: [], cierres_caja: [], v_stock_productos_ubicacion: [],
}
const T = JSON.parse(sessionStorage.getItem('tablas') || 'null') || INICIAL
const guardar = () => sessionStorage.setItem('tablas', JSON.stringify(T))
window.__rpc = []
window.__tablas = T
const EFECTO = {
  editar_producto: (p) => Object.assign(T.productos.find((x) => x.id === p.p_producto_id), p.p_cambios),
  editar_presentacion: (p) => { const x = T.presentaciones.find((y) => y.id === p.p_presentacion_id); if (p.p_cambios.precio) x.precio_venta = p.p_cambios.precio },
  eliminar_producto: (p) => { T.productos.find((x) => x.id === p.p_producto_id).activo = false },
  eliminar_presentacion: (p) => { T.presentaciones.find((x) => x.id === p.p_presentacion_id).usable_en_venta = false },
  editar_venta: (p) => { if (p.p_cambios.anular) Object.assign(T.ventas.find((x) => x.id === p.p_venta_id), { total: 0, anulada_en: 'x' }) },
  editar_compra: (p) => { if (p.p_cambios.anular) Object.assign(T.compras.find((x) => x.id === p.p_compra_id), { total: 0, anulada_en: 'x' }) },
}
window.supabase = { createClient: () => ({
  from: (t) => {
    let filas = T[t] || []
    const c = {
      insert: (f) => { (T[t] = T[t] || []).push(...f); guardar(); return c },
      delete: () => { window.__borrado = t; return c },
      eq: (col, v) => { filas = filas.filter((x) => x[col] === v); return c },
      then: (ok, ko) => Promise.resolve({ data: structuredClone(filas).map((f) => t === 'productos' ? { ...f, presentaciones: T.presentaciones.filter((x) => x.producto_id === f.id) } : f), error: null }).then(ok, ko),
    }
    for (const m of ['select', 'order', 'gt', 'lte', 'gte', 'in', 'limit']) c[m] = () => c
    return c
  },
  rpc: async (n, p) => {
    window.__rpc.push({ n, p })
    if (window.__sinMigracion) return { data: null, error: { code: 'PGRST202', message: 'x' } }
    if (p.p_pin !== '4321') return { data: null, error: { code: 'P0001', message: 'No se guardó el cambio. Falta: un PIN de autorización correcto.' } }
    EFECTO[n](p); guardar()
    return { data: null, error: null }
  },
  auth: { getSession: async () => ({ data: { session: null } }), signOut: async () => ({}) },
}) }`
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png' }
const servidor = http.createServer((req, res) => {
  const archivo = path.join(SRC, new URL(req.url, 'http://x').pathname)
  if (!archivo.startsWith(SRC) || !fs.existsSync(archivo) || fs.statSync(archivo).isDirectory()) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': (MIME[path.extname(archivo)] || 'application/octet-stream') + '; charset=utf-8' })
  fs.createReadStream(archivo).pipe(res)
})

async function abrir(navegador, base, pagina, { rol = 'admin', tema = 'dark', ancho = 1366 } = {}) {
  const ctx = await navegador.newContext({ serviceWorkers: 'block', viewport: { width: ancho, height: 800 } })
  await ctx.addInitScript(([rol, tema]) => {
    window.__online = true
    Object.defineProperty(Navigator.prototype, 'onLine', { get: () => window.__online })
    localStorage.setItem('theme', tema)
    localStorage.setItem('campo_alto_session', JSON.stringify({ user_id: 'u', email: 'u@x', rol, nombre_completo: 'Prueba', expira_en: Date.now() + 3600000 }))
  }, [rol, tema])
  await ctx.route('**/vendor/supabase.js', (r) => r.fulfill({ contentType: 'application/javascript', body: SUPABASE_FALSO }))
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort())
  const p = await ctx.newPage()
  p.setDefaultTimeout(10000)
  p.errores = []
  p.on('pageerror', (e) => p.errores.push(e.message))
  p.on('dialog', (d) => { p.errores.push('diálogo: ' + d.message()); return d.accept() })
  await p.goto(`${base}/${pagina}`)
  p.falta = () => p.locator('#edicion-falta').innerText()
  p.rpcs = () => p.evaluate(() => window.__rpc)
  p.autorizar = async (pin = '4321') => {
    await p.fill('#edicion-motivo', 'Error al digitar los datos')
    await p.fill('#edicion-pin', pin)
    await p.click('#edicion-guardar')
  }
  p.cerrada = () => p.locator('#modal-edicion').waitFor({ state: 'detached' })
  p.campo = (etiqueta, i = 0) => p.locator('#modal-edicion').getByLabel(etiqueta).nth(i)
  p.foto = (nombre) => CAPTURAS && p.screenshot({ path: path.join(CAPTURAS, nombre + '.png') })
  return p
}

async function cierre(navegador, base) {
  const p = await abrir(navegador, base, 'cajero-cierre.html', { rol: 'vendedor' })
  const ok = (c, m, e) => assert(c, `[cierre vendedor] ${m}`, e)
  for (const [id, n] of [['cant-100', 1], ['cant-1', 2], ['cant-50c', 3], ['cant-25c', 1], ['cant-10c', 3], ['cant-5c', 1]]) await p.fill('#' + id, String(n))
  ok(await p.locator('#total-monto-real').innerText() === 'Q 104.10', 'Suma 50, 25, 10 y 5 centavos', await p.locator('#total-monto-real').innerText())
  if (CAPTURAS) await p.locator('#cant-5c').scrollIntoViewIfNeeded()
  await p.foto('cierre-centavos')
  await p.click('#btn-enviar-cierre')
  await p.locator('#modal-cierre-exito').waitFor()
  const c = await p.evaluate(() => window.__tablas.cierres_caja[0])
  ok(c.monto_real === 104.1 && /Q1x2, 50ctvx3, 25ctvx1, 10ctvx3, 5ctvx1$/.test(c.observaciones), 'El cierre guarda el total y el conteo de monedas', c)
  ok(p.errores.length === 0, 'Sin errores', p.errores)
  await p.context().close()
}

async function inventario(navegador, base) {
  const p = await abrir(navegador, base, 'inventario.html')
  const ok = (c, m, e) => assert(c, `[inventario] ${m}`, e)
  const fila = (nombre) => p.locator('#tabla-productos tr', { hasText: nombre })
  await fila('Zinc').locator('.btn-editar-producto').click()
  ok(/Cambiar al menos un dato[\s\S]*motivo[\s\S]*PIN/.test(await p.falta()), 'Al abrir indica todo lo que falta', await p.falta())
  await p.click('#edicion-guardar', { force: true }) // está en aria-disabled
  ok((await p.rpcs()).length === 0 && await p.locator('#modal-edicion').isVisible(), 'Con algo pendiente no envía nada')
  await p.campo('Nombre').fill('')
  ok(/Escribir el nombre/.test(await p.falta()), 'Nombre vacío: lo señala')
  await p.campo('Nombre').fill('Zinc Plus')
  await p.campo('Costo').fill('5.25')
  await p.fill('#edicion-motivo', 'corto')
  ok(/faltan 5 letras/.test(await p.falta()) && !/Cambiar al menos/.test(await p.falta()), 'Motivo corto: dice cuánto falta', await p.falta())
  await p.foto('editar-producto-oscuro')
  await p.evaluate(() => { window.__online = false; window.dispatchEvent(new Event('offline')) })
  ok(/conexión a internet/.test(await p.falta()), 'Sin internet: lo indica')
  await p.evaluate(() => { window.__online = true; window.dispatchEvent(new Event('online')) })
  await p.autorizar('0000')
  await p.locator('#edicion-falta', { hasText: 'PIN de autorización correcto' }).waitFor()
  ok(await p.locator('#edicion-pin').inputValue() === '' && await p.campo('Nombre').inputValue() === 'Zinc Plus', 'PIN malo: avisa y no pierde lo escrito')
  await p.evaluate(() => { window.__sinMigracion = true })
  await p.autorizar()
  await p.locator('#edicion-falta', { hasText: 'migración 40' }).waitFor()
  await p.evaluate(() => { window.__sinMigracion = false })
  await p.autorizar()
  await p.cerrada()
  const r = (await p.rpcs()).at(-1)
  ok(r.n === 'editar_producto' && JSON.stringify(r.p.p_cambios) === '{"nombre":"Zinc Plus","precio_costo":5.25}' && r.p.p_motivo === 'Error al digitar los datos', 'Envía solo lo que cambió, con PIN y motivo', r)
  await fila('Zinc Plus').waitFor()

  // Presentación: editar y eliminar, y que no reaparezca.
  await fila('Hierro').locator('.btn-abrir-presentaciones').click()
  await p.click('.btn-editar-pres')
  await p.campo('Precio de venta').fill('11.50')
  await p.keyboard.press('Escape')
  ok(await p.locator('#modal-edicion').count() === 0 && await p.locator('#modal-presentaciones').isVisible(), 'Escape cierra solo la ventana de edición')
  await p.click('.btn-editar-pres')
  await p.campo('Precio de venta').fill('11.50')
  await p.autorizar()
  await p.cerrada()
  await p.locator('#tabla-presentaciones', { hasText: 'Q11.50' }).waitFor()
  await p.click('.btn-eliminar-pres')
  ok(/Es la única/.test(await p.locator('#modal-edicion').innerText()), 'Avisa si es la única presentación')
  await p.autorizar()
  await p.cerrada()
  await p.locator('#tabla-presentaciones', { hasText: 'No hay presentaciones' }).waitFor()
  await p.reload()
  await fila('Hierro').waitFor()
  const pres = await p.evaluate(() => window.__tablas.presentaciones.filter((x) => x.producto_id === 'p2'))
  ok(pres.length === 1 && pres[0].usable_en_venta === false, 'Al recargar, la presentación eliminada NO se vuelve a crear', pres)

  // Producto
  await fila('Zinc Plus').locator('.btn-eliminar-producto').click()
  ok(/20\.00 ml en existencia saldrán/.test(await p.locator('#modal-edicion').innerText()), 'Avisa qué pasa con las existencias')
  await p.foto('eliminar-producto')
  await p.click('#edicion-guardar', { force: true }) // está en aria-disabled
  ok(!(await p.rpcs()).some((x) => x.n === 'eliminar_producto'), 'Sin motivo ni PIN no elimina')
  await p.autorizar()
  await p.cerrada()
  await p.waitForFunction(() => !document.getElementById('tabla-productos').textContent.includes('Zinc Plus') && document.getElementById('tabla-productos').textContent.includes('Hierro'))
  await p.reload()
  await fila('Hierro').waitFor()
  ok(await fila('Zinc Plus').count() === 0 && await p.locator('#total-productos-count').innerText() === '1 productos', 'Al recargar la aplicación, el producto eliminado NO vuelve a aparecer')
  ok(await p.evaluate(() => window.__borrado === undefined), 'No borra filas directamente')
  ok(p.errores.length === 0, 'Sin errores', p.errores)
  await p.context().close()
}

async function ventas(navegador, base) {
  const p = await abrir(navegador, base, 'facturacion.html', { tema: 'light' })
  const ok = (c, m, e) => assert(c, `[ventas] ${m}`, e)
  await p.click('.btn-editar-venta')
  await p.campo('Cantidad').fill('1')
  await p.campo('Precio cobrado').fill('70')
  ok(await p.locator('#edicion-total').innerText() === 'Total: Q150.00 → Q70.00', 'Muestra el total nuevo')
  await p.campo('Tipo de pago').selectOption('CREDITO')
  ok(/Elegir el cliente/.test(await p.falta()), 'Crédito sin cliente: lo indica')
  await p.foto('editar-venta-claro')
  await p.campo('Cliente').selectOption('c1')
  await p.autorizar()
  await p.cerrada()
  const r = (await p.rpcs()).at(-1)
  ok(r.n === 'editar_venta' && JSON.stringify(r.p.p_cambios) === '{"cliente_id":"c1","tipo_pago":"CREDITO","items":[{"id":"d1","cantidad":1,"precio":70}]}', 'Envía cliente, pago y renglón corregidos', r)
  await p.click('.btn-editar-venta')
  await p.check('#edicion-anular')
  ok(/→ Q0\.00/.test(await p.locator('#edicion-total').innerText()) && await p.campo('Cantidad').isDisabled(), 'Anular: total en Q0 y campos bloqueados')
  await p.autorizar()
  await p.cerrada()
  await p.locator('#tabla-ventas', { hasText: 'Anulada' }).waitFor()
  ok(await p.locator('.btn-editar-venta').count() === 0 && /^0 ventas/.test(await p.locator('#stat-pendientes-count').innerText()), 'La venta anulada no se edita ni cuenta como pendiente')
  await p.click('#tab-facturadas')
  await p.click('.btn-editar-venta')
  await p.campo('No. factura').fill('')
  ok(/número de factura/.test(await p.falta()), 'Factura vacía: lo indica')
  await p.campo('No. factura').fill('A-2')
  await p.autorizar()
  await p.cerrada()
  ok((await p.rpcs()).at(-1).p.p_cambios.numero_factura === 'A-2', 'Corrige el número de factura')
  ok(p.errores.length === 0, 'Sin errores', p.errores)
  await p.context().close()
}

async function compras(navegador, base) {
  const p = await abrir(navegador, base, 'compras.html', { ancho: 400 })
  const ok = (c, m, e) => assert(c, `[compras] ${m}`, e)
  await p.click('.btn-editar-compra')
  await p.campo('No. lote').fill('')
  ok(/número de lote de Zinc/.test(await p.falta()), 'Lote vacío: dice de qué producto')
  await p.campo('No. lote').fill('L-2')
  await p.campo('Cantidad').fill('15')
  await p.campo('Proveedor').selectOption('prov2')
  ok(await p.locator('#edicion-total').innerText() === 'Total: Q80.00 → Q60.00', 'Muestra el total nuevo')
  const caja = await p.locator('#modal-edicion [role=dialog]').boundingBox()
  ok(caja.x >= 0 && caja.x + caja.width <= 400 && caja.height <= 800 && await p.locator('#edicion-guardar').isVisible(), 'En celular la ventana cabe completa', caja)
  await p.foto('editar-compra-celular')
  await p.autorizar()
  await p.cerrada()
  const r = (await p.rpcs()).at(-1)
  ok(r.n === 'editar_compra' && JSON.stringify(r.p.p_cambios) === '{"proveedor_id":"prov2","items":[{"id":"dk1","cantidad":15,"numero_lote":"L-2"}]}', 'Envía solo lo corregido', r)
  await p.click('.btn-editar-compra')
  await p.check('#edicion-anular')
  await p.autorizar()
  await p.cerrada()
  await p.locator('#tabla-compras', { hasText: 'Anulada' }).waitFor()
  ok(await p.locator('.btn-editar-compra').count() === 0, 'Una compra anulada ya no se edita')
  ok(p.errores.length === 0, 'Sin errores', p.errores)
  await p.context().close()
}

async function kardex(navegador, base) {
  const p = await abrir(navegador, base, 'kardex.html')
  const ok = (c, m, e) => assert(c, `[kardex] ${m}`, e)
  await p.evaluate(() => {
    const fila = { created_at: '2026-12-01T10:00:00Z', productos: { nombre: 'Zinc', unidad_base: 'ml' } }
    window.__tablas.movimientos_inventario.push({ ...fila, id: 1, tipo_movimiento: 'EDICION', cantidad: 0, observaciones: 'Motivo: <img src=x onerror="window.__xss=1">' },
      { ...fila, id: 2, tipo_movimiento: 'AJUSTE_ENTRADA', cantidad: 3, observaciones: 'Motivo: ok' })
    document.getElementById('form-filtros').requestSubmit()
  })
  const tabla = p.locator('#tabla-kardex')
  await tabla.locator('tr', { hasText: 'EDICIÓN' }).waitFor()
  ok(/AJUSTE ENTRADA/.test(await tabla.innerText()) && !/ENTRADA COMPRA/.test(await tabla.innerText()), 'Distingue ediciones y ajustes de las compras')
  ok(await tabla.locator('img').count() === 0 && await p.evaluate(() => !window.__xss), 'El motivo se muestra como texto')
  await p.foto('kardex-edicion')
  ok(p.errores.length === 0, 'Sin errores', p.errores)
  await p.context().close()
}

;(async () => {
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${servidor.address().port}`
  const navegador = await chromium.launch()
  try {
    await Promise.all([cierre, inventario, ventas, compras, kardex].map((f) => f(navegador, base)))
  } finally {
    await navegador.close()
    servidor.close()
  }
  console.log(fallados ? `\n❌ ${fallados} prueba(s) fallaron` : '\n✅ Todo pasó')
  process.exit(fallados ? 1 : 0)
})().catch((e) => { console.error('❌', e); process.exit(1) })
