/**
 * Pruebas E2E: descuento escribiendo el precio final en quetzales, en los
 * dos POS. Supabase se reemplaza por un cliente falso (el PIN es 1234).
 * Ejecución: node tests/descuento-por-precio.test.js
 */
const http = require('http')
const fs = require('fs')
const path = require('path')
const { chromium } = require('playwright')

const SRC = path.join(__dirname, '..', 'src')
const AREA = '22222222-2222-2222-2222-222222222222'
const CAPTURAS = process.env.CAPTURAS // opcional: carpeta donde guardar imágenes
let fallados = 0
function assert(ok, mensaje) {
  console.log(`  ${ok ? '✅ PASÓ' : '❌ FALLÓ'}: ${mensaje}`)
  if (!ok) fallados++
}

const SUPABASE_FALSO = `
window.supabase = { createClient: () => ({
  from: () => { const c = new Proxy({}, { get: (_, m) => m === 'then' ? (ok) => Promise.resolve({ data: [], error: null }).then(ok) : () => c }); return c },
  rpc: async (n, p) => ({ data: n === 'validar_pin_supervisor' ? p.p_pin === '1234' : null, error: null }),
  auth: { getSession: async () => ({ data: { session: null } }), signOut: async () => ({}) },
}) }`
const SEMBRAR = '<!doctype html><script src="/vendor/dexie.js"></script><script src="/db.js"></script>'
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png' }
const servidor = http.createServer((req, res) => {
  const ruta = new URL(req.url, 'http://x').pathname
  if (ruta === '/sembrar') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(SEMBRAR)
  const archivo = path.join(SRC, ruta)
  if (!archivo.startsWith(SRC) || !fs.existsSync(archivo) || fs.statSync(archivo).isDirectory()) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': (MIME[path.extname(archivo)] || 'application/octet-stream') + '; charset=utf-8' })
  fs.createReadStream(archivo).pipe(res)
})

async function probar(navegador, base, pagina, rol) {
  const ok = (c, m) => assert(c, `[${pagina}] ${m}`)
  const ctx = await navegador.newContext({ serviceWorkers: 'block', viewport: { width: 1366, height: 768 } })
  await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false }))
  await ctx.route('**/vendor/supabase.js', (r) => r.fulfill({ contentType: 'application/javascript', body: SUPABASE_FALSO }))
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort())
  const p = await ctx.newPage()
  p.setDefaultTimeout(10000)
  const errores = []
  const dialogos = []
  p.on('pageerror', (e) => errores.push(e.message))
  p.on('dialog', (d) => {
    dialogos.push({ tipo: d.type(), texto: d.message(), defecto: d.defaultValue() })
    return d.accept()
  })
  await p.goto(`${base}/sembrar`)
  await p.waitForFunction(() => window.CampoAltoDB)
  await p.evaluate(async ({ AREA, rol }) => {
    localStorage.setItem('campo_alto_session', JSON.stringify({ user_id: 'u', email: 'u@x', rol, nombre_completo: 'Prueba', expira_en: Date.now() + 3600000 }))
    const productos = { id: 'p1', nombre: 'Concentrado', unidad_base: 'unidad', stock_base: 100, categoria: 'Alimentos' }
    await window.CampoAltoDB.presentaciones.bulkPut([
      { id: 'uni', producto_id: 'p1', nombre_presentacion: 'Bolsa', factor_conversion: 1, precio_venta: 75, productos },
      { id: 'caja', producto_id: 'p1', nombre_presentacion: 'Caja', factor_conversion: 10, precio_venta: 850, productos },
    ])
    await window.CampoAltoDB.stock_ubicacion.put({ producto_id: 'p1', ubicacion_id: AREA, stock_disponible: 100 })
  }, { AREA, rol })
  await p.goto(`${base}/${pagina}`)

  const pinVisible = () => p.locator('#modal-pin-supervisor').isVisible()
  const total = () => p.locator('#total-carrito').innerText()
  const ventana = p.locator('#modal-precio-rebajado')
  // Escribe el precio y continúa; si lo rechaza devuelve el motivo y cierra.
  const escribir = async (boton, texto) => {
    await p.click(boton)
    const pedido = { texto: await ventana.innerText(), defecto: await p.inputValue('#precio-rebajado') }
    await p.fill('#precio-rebajado', texto)
    await p.keyboard.press('Enter')
    const error = await ventana.isVisible() ? await p.locator('#precio-rebajado-error').innerText() : ''
    if (error) await p.keyboard.press('Escape')
    return { ...pedido, error }
  }
  const rebajar = (texto) => escribir('.btn-descuento-item', texto)
  const autorizar = async () => {
    await p.fill('#input-pin-supervisor', '1234')
    await p.click('#btn-autorizar-pin')
    await p.locator('#modal-pin-supervisor').waitFor({ state: 'hidden' })
  }

  const conversiones = await p.evaluate(() => ['Q67.75', ' 67,75 ', '1,250.50', '1,250', '', 'abc', '-5', '10%', '1.2.3'].map(window.VentaOffline.leerPrecio))
  ok(JSON.stringify(conversiones) === JSON.stringify([67.75, 67.75, 1250.5, 1250, null, null, null, null, null]), 'Entiende Q, comas y miles; rechaza lo que no es precio')
  const totales = await p.evaluate(() => {
    const { porcentajesParaTotal, totalCarrito, totalNormal } = window.VentaOffline
    let mal = 0
    const carritos = [[[3, 10]], [[1, 75], [7, 3.33], [1.333, 67.75]], [[250, 0.35], [2, 4321.5], [0.5, 99.99]], [[1, 0], [3, 0.01]]]
    for (const c of carritos) {
      const carrito = c.map(([cantidad, precioVenta]) => ({ cantidad, precioVenta }))
      const normal = Math.round(totalNormal(carrito) * 100)
      for (let i = 0; i <= 500; i++) {
        const meta = Math.round(normal * i / 500) / 100
        const pct = porcentajesParaTotal(carrito, meta)
        if (pct.some((x) => x < 0 || x > 100) || totalCarrito(carrito.map((it, k) => ({ ...it, descuentoPorcentaje: pct[k] }))) !== meta) mal++
      }
    }
    return mal
  })
  ok(totales === 0, 'El total final repartido siempre suma exacto (2,004 casos)')
  const inexactos = await p.evaluate(() => {
    const { precioEfectivo, porcentajeParaPrecio } = window.VentaOffline
    let mal = 0
    for (const normal of [0.5, 75, 850, 4321.5, 25000]) {
      for (let i = 0; i <= 2000; i++) {
        const nuevo = Math.round(normal * 100 * i / 2000) / 100
        if (precioEfectivo({ precioVenta: normal, descuentoPorcentaje: porcentajeParaPrecio(normal, nuevo) }) !== nuevo) mal++
      }
    }
    return mal
  })
  ok(inexactos === 0, 'El porcentaje calculado siempre regresa al precio exacto (10,005 casos)')

  await p.click('#btn-aplicar-descuento-cart')
  ok(/Agrega productos/.test(await p.locator('.toast').innerText()) && await ventana.count() === 0, 'Descuento sin productos: explica qué falta')

  await p.click('.btn-agregar-carrito')
  await p.locator('#modal-pres-pos-lista button').filter({ hasText: 'Bolsa' }).click()
  await p.fill('.input-cantidad-item', '4')
  await p.keyboard.press('Tab')

  const malos = []
  for (const malo of ['80', 'abc', '']) malos.push(await rebajar(malo))
  ok(malos.every((m) => /precio válido.*Q75\.00/.test(m.error)) && dialogos.length === 0 && !await pinVisible() && await total() === 'Q300.00', 'Rechaza un precio mayor al normal, texto o vacío')
  ok(/Precio normal.*Q75\.00/.test(malos[0].texto) && malos[0].defecto === '75.00', 'Pide el precio en quetzales y muestra el normal')

  await rebajar('67.75')
  const descripcion = await p.locator('#desc-accion-pin').innerText()
  ok(/Q67\.75/.test(descripcion) && /Q75\.00/.test(descripcion) && /9\.67%/.test(descripcion), 'El supervisor ve precio nuevo, normal y % antes del PIN')
  ok(await total() === 'Q300.00', 'No se aplica antes de autorizar')
  if (CAPTURAS) await p.waitForTimeout(400).then(() => p.screenshot({ path: path.join(CAPTURAS, 'pin-' + pagina + '.png') }))
  await autorizar()
  ok(await total() === 'Q271.00' && /Q67\.75 c\/u \(-9\.67%\)/.test(await p.locator('#lista-carrito').innerText()), '4 x Q67.75 = Q271.00 y el carrito muestra precio y %')
  if (CAPTURAS) await p.screenshot({ path: path.join(CAPTURAS, 'desc-' + pagina + '.png') })

  const excedido = await escribir('#btn-aplicar-descuento-cart', '301')
  ok(!await pinVisible() && /Q300\.00/.test(excedido.error), 'Descuento al total: rechaza más que el total normal')
  await escribir('#btn-aplicar-descuento-cart', '250.01')
  ok(/Q250\.01/.test(await p.locator('#desc-accion-pin').innerText()), 'Descuento al total: el supervisor ve el total final')
  await autorizar()
  ok(await total() === 'Q250.01', 'Descuento al total: el carrito queda en Q250.01 exactos')

  await p.selectOption('.select-presentacion-item', 'caja')
  ok(await total() === 'Q3,400.00', 'Al cambiar de presentación se quita el precio autorizado para la otra')
  await rebajar('799.99')
  await autorizar()

  await p.click('#btn-completar-venta')
  await p.locator('#modal-exito').waitFor()
  const { venta, ticket } = await p.evaluate(async () => ({
    venta: (await window.CampoAltoDB.sync_queue.toArray())[0].payload,
    ticket: document.getElementById('ticket-impresion').textContent,
  }))
  const linea = venta.items[0]
  ok(linea.precio_venta === 850 && linea.precio_efectivo === 799.99 && Math.abs(linea.descuento_porcentaje - 5.883529) < 1e-6 && Math.abs(venta.total - 3199.96) < 1e-6, 'La venta guarda precio normal, % calculado y total exacto')
  ok(/Q799\.99 c\/u/.test(ticket) && /Q3,199\.96/.test(ticket), 'El ticket muestra el precio rebajado y el total')
  ok(errores.length === 0, 'Sin errores de JavaScript ' + errores.join(' | '))
  await ctx.close()
}

;(async () => {
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${servidor.address().port}`
  const navegador = await chromium.launch()
  try {
    await Promise.all([probar(navegador, base, 'pos.html', 'admin'), probar(navegador, base, 'cajero-pos.html', 'vendedor')])
  } finally {
    await navegador.close()
    servidor.close()
  }
  console.log(fallados ? `\n❌ ${fallados} prueba(s) fallaron` : '\n✅ Todo pasó')
  process.exit(fallados ? 1 : 0)
})().catch((e) => { console.error('❌', e); process.exit(1) })
