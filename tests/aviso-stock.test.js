/**
 * Aviso de existencia baja por producto.
 * Ejecución: node tests/aviso-stock.test.js
 * Pantallas reales con un Supabase de mentira, y los permisos de la tabla
 * sobre las migraciones reales (PGlite).
 */
const fs = require('fs')
const http = require('http')
const path = require('path')
const { chromium } = require('playwright')
const { crearBase, consultarComo } = require('./helpers/pg-supabase')

const SRC = path.join(__dirname, '..', 'src')
const BODEGA = '11111111-1111-1111-1111-111111111111'
let fallados = 0
function assert(ok, mensaje, extra) {
  console.log(`  ${ok ? '✅ PASÓ' : '❌ FALLÓ'}: ${mensaje}${ok || extra === undefined ? '' : ' → ' + JSON.stringify(extra)}`)
  if (!ok) fallados++
}

// Guarda en localStorage para que un cambio en Inventario se vea en el Resumen.
const SUPABASE_FALSO = `
const prod = (id, nombre, stock_base, activo = true) => ({ id, nombre, stock_base, activo, unidad_base: 'unidad', categoria: 'General', presentaciones: [{ id: 'x' + id, nombre_presentacion: 'Unidad', factor_conversion: 1, precio_venta: 5 }], productos_costos: [{ precio_costo: 2 }] })
const T = { productos: [prod('p1', 'Zinc', 40), prod('p2', 'Hierro', 8), prod('p3', 'Calcio', 0), prod('p4', 'Baja', 1, false)] }
const leer = () => JSON.parse(localStorage.getItem('minimos') || '[]')
window.__rpc = []
window.supabase = { createClient: () => ({
  from: (t) => {
    let filas = t === 'stock_minimo_ubicacion' ? leer().map((m) => ({ ...m, productos: T.productos.find((p) => p.id === m.producto_id) })) : (T[t] || [])
    let borrar = false, error = null
    const c = {
      eq: (k, v) => { filas = filas.filter((f) => f[k] === v); return c },
      lte: (k, v) => { filas = filas.filter((f) => f[k] <= v); return c },
      delete: () => { borrar = true; return c },
      upsert: (f) => {
        if (window.__fallar) { error = { message: 'falla simulada' }; return c }
        localStorage.setItem('minimos', JSON.stringify([...leer().filter((m) => m.producto_id !== f.producto_id), f])); return c
      },
      then: (ok, ko) => {
        if (borrar) { const ids = filas.map((f) => f.producto_id); localStorage.setItem('minimos', JSON.stringify(leer().filter((m) => !ids.includes(m.producto_id)))) }
        return Promise.resolve({ data: error ? null : structuredClone(filas), error }).then(ok, ko)
      },
    }
    for (const m of ['select', 'order', 'gt', 'gte', 'in', 'is', 'limit', 'range', 'or', 'not', 'neq', 'lt', 'single', 'maybeSingle']) c[m] = () => c
    return c
  },
  rpc: async (n, p) => { window.__rpc.push({ n, p }); return { data: 'nuevo', error: null } },
  auth: { getSession: async () => ({ data: { session: null } }), signOut: async () => ({}) },
}) }`

const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png' }
const servidor = http.createServer((req, res) => {
  const archivo = path.join(SRC, new URL(req.url, 'http://x').pathname)
  if (!archivo.startsWith(SRC) || !fs.existsSync(archivo) || fs.statSync(archivo).isDirectory()) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': (MIME[path.extname(archivo)] || 'application/octet-stream') + '; charset=utf-8' })
  fs.createReadStream(archivo).pipe(res)
})

async function pantallas() {
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${servidor.address().port}`
  const navegador = await chromium.launch()
  try {
    const ctx = await navegador.newContext({ serviceWorkers: 'block', viewport: { width: 1366, height: 768 } })
    await ctx.addInitScript(() => localStorage.setItem('campo_alto_session', JSON.stringify({ user_id: 'u', email: 'a@x', rol: 'admin', nombre_completo: 'Ana', expira_en: Date.now() + 36e5 })))
    await ctx.route('**/vendor/supabase.js', (r) => r.fulfill({ contentType: 'application/javascript', body: SUPABASE_FALSO }))
    const p = await ctx.newPage()
    p.setDefaultTimeout(10000)
    const errores = []
    p.on('pageerror', (e) => errores.push(e.message))
    p.on('dialog', (d) => { errores.push('dialogo: ' + d.message()); return d.accept() })
    const minimos = () => p.evaluate(() => JSON.parse(localStorage.getItem('minimos') || '[]').map((m) => [m.producto_id, m.ubicacion_id, m.stock_minimo]))
    const fila = (nombre) => p.locator('#tabla-productos tr', { hasText: nombre })
    const resumen = async () => {
      await p.goto(`${base}/admin.html`)
      await p.waitForFunction(() => !/Cargando/.test(document.getElementById('stat-stock-sub').textContent))
      return { total: await p.textContent('#stat-stock'), lista: (await p.locator('#lista-stock-bajo li').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim()) }
    }

    console.log('\n==> Pantallas')
    let r = await resumen()
    assert(r.total === '2 productos' && r.lista.join('|') === 'Calcio Agotado|Hierro 8 de 10 unidad', 'Sin avisos propios, el Resumen sigue avisando en 10', r)

    await p.goto(`${base}/inventario.html?estado=bajo`)
    await fila('Hierro').waitFor()
    assert(await p.textContent('#total-productos-count') === '2 de 3 productos', 'Inventario coincide con el Resumen')
    await p.click('#btn-limpiar-filtros')
    assert(/Disponible/.test(await fila('Zinc').textContent()) && /Avisa en 10/.test(await fila('Zinc').textContent()), 'Cada producto muestra en cuánto avisa')

    await fila('Zinc').locator('.btn-aviso-stock').click()
    await p.keyboard.press('Escape')
    assert(!await p.isVisible('#modal-aviso-stock') && (await minimos()).length === 0, 'Escape cierra sin guardar')

    await fila('Zinc').locator('.btn-aviso-stock').click()
    assert(!await p.isVisible('#btn-aviso-general'), 'Sin aviso propio no ofrece volver al general')
    await p.fill('#aviso-stock-cantidad', '-1')
    await p.click('#btn-guardar-aviso')
    assert(await p.isVisible('#modal-aviso-stock') && (await minimos()).length === 0, 'No acepta cantidades negativas')
    await p.fill('#aviso-stock-cantidad', '50')
    await p.evaluate(() => { window.__fallar = true })
    await p.click('#btn-guardar-aviso')
    await p.locator('.toast-error', { hasText: 'falla simulada' }).waitFor()
    assert(await p.isVisible('#modal-aviso-stock') && await p.inputValue('#aviso-stock-cantidad') === '50', 'Si falla, avisa y conserva lo escrito')
    await p.evaluate(() => { window.__fallar = false })
    await p.click('#btn-guardar-aviso')
    await fila('Zinc').getByText('Avisa en 50').waitFor()
    assert(JSON.stringify(await minimos()) === JSON.stringify([['p1', BODEGA, 50]]), 'Guarda la cantidad del producto', await minimos())
    assert(/Baja/.test(await fila('Zinc').textContent()), 'Con 40 y aviso en 50, pasa a existencia baja')

    await fila('Hierro').locator('.btn-aviso-stock').click()
    await p.fill('#aviso-stock-cantidad', '5')
    await p.click('#btn-guardar-aviso')
    await fila('Hierro').getByText('Avisa en 5').waitFor()
    assert(/Disponible/.test(await fila('Hierro').textContent()), 'Con 8 y aviso en 5, deja de avisar')

    r = await resumen()
    assert(r.total === '2 productos' && r.lista.join('|') === 'Calcio Agotado|Zinc 40 de 50 unidad', 'El Resumen respeta el aviso de cada producto', r)

    await p.goto(`${base}/inventario.html`)
    await fila('Zinc').locator('.btn-aviso-stock').click()
    await p.click('#btn-aviso-general')
    await fila('Zinc').getByText('Avisa en 10').waitFor()
    assert((await minimos()).every(([id]) => id !== 'p1'), 'Puede volver al aviso general')

    await p.click('#btn-nuevo-producto')
    for (const [id, v] of Object.entries({ nombre: 'Nuevo', categoria: 'General', stock: '5', lote: 'L1', vencimiento: '2030-01-01', costo: '1', aviso: '12' })) await p.fill('#prod-' + id, v)
    await p.keyboard.press('Escape')
    if (!await p.isVisible('#modal-producto')) await p.click('#btn-nuevo-producto')
    await p.click('#btn-guardar')
    await p.locator('#modal-producto').waitFor({ state: 'hidden' })
    assert((await minimos()).some(([id, , n]) => id === 'nuevo' && n === 12), 'El alta guarda el aviso del producto nuevo', await minimos())
    const alta = await p.evaluate(() => window.__rpc[0])
    assert(alta.n === 'crear_producto_completo' && Object.keys(alta.p).length === 12, 'La creación del producto envía los mismos datos de siempre')

    await p.goto(`${base}/compras.html`)
    await p.click('#btn-nuevo-compra')
    await p.click('#btn-nuevo-producto-compra')
    for (const [id, v] of Object.entries({ nombre: 'Otro', categoria: 'General', costo: '1', precio: '2', aviso: '7' })) await p.fill('#nuevo-prod-' + id, v)
    await p.click('#titulo-producto-compra')
    await p.click('#btn-guardar-producto-compra')
    await p.locator('#modal-producto-compra').waitFor({ state: 'hidden' })
    assert((await minimos()).some(([id, , n]) => id === 'nuevo' && n === 7), 'También al crear el producto desde una compra')
    assert(errores.length === 0, 'Sin errores de JavaScript', errores)
  } finally {
    await navegador.close()
    servidor.close()
  }
}

async function permisos() {
  const db = await crearBase()
  const [ADMIN, CAJERO, P] = ['aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-00000000000a', 'bbbbbbbb-0000-4000-8000-000000000001']
  await db.exec(`INSERT INTO auth.users (id, email) VALUES ('${ADMIN}', 'a@x'), ('${CAJERO}', 'c@x');
    INSERT INTO perfiles (id, rol, nombre_completo) VALUES ('${ADMIN}', 'admin', 'Ana'), ('${CAJERO}', 'vendedor', 'Caja') ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol;
    INSERT INTO productos (id, nombre, unidad_base, stock_base) VALUES ('${P}', 'Zinc', 'ml', 4);`)
  // Lo mismo que envía el upsert de la app.
  const guardar = (quien, n) => consultarComo(db, quien, `INSERT INTO stock_minimo_ubicacion (producto_id, ubicacion_id, stock_minimo) VALUES ($1, $2, $3)
    ON CONFLICT (producto_id, ubicacion_id) DO UPDATE SET stock_minimo = EXCLUDED.stock_minimo`, [P, BODEGA, n]).then(() => true, () => false)
  const actual = async () => (await db.query('SELECT stock_minimo::float n FROM stock_minimo_ubicacion')).rows.map((f) => f.n).join()
  const res = [await guardar(ADMIN, 30), await guardar(ADMIN, 45.5), await actual(), await guardar(CAJERO, 1), await guardar(null, 1), await actual()]
  await consultarComo(db, CAJERO, 'DELETE FROM stock_minimo_ubicacion')
  const trasCajero = await actual()
  await consultarComo(db, ADMIN, 'DELETE FROM stock_minimo_ubicacion WHERE producto_id = $1', [P])
  const stock = (await db.query('SELECT stock_base::float n FROM productos')).rows[0].n
  return { res, trasCajero, final: await actual(), stock }
}

;(async () => {
  const [, pg] = await Promise.all([pantallas(), permisos()])
  console.log('\n==> Permisos en la base')
  assert(pg.res[0] && pg.res[1] && pg.res[2] === '45.5', 'El administrador guarda y corrige el aviso, sin duplicarlo', pg)
  assert(!pg.res[3] && !pg.res[4] && pg.res[5] === '45.5' && pg.trasCajero === '45.5', 'Un cajero o alguien sin sesión no puede cambiarlo', pg)
  assert(pg.final === '' && pg.stock === 4, 'Quitarlo no toca las existencias', pg)
  console.log(fallados ? `\n❌ ${fallados} prueba(s) fallaron` : '\n✅ Todo pasó')
  process.exit(fallados ? 1 : 0)
})().catch((e) => { console.error('❌', e); process.exit(1) })
