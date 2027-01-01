/**
 * Suite de Pruebas: el POS cuando el internet falla sin que el navegador lo sepa.
 * Ejecución: node tests/internet-inestable.test.js
 *
 * Usa el supabase-js REAL (con sus reintentos) y el Service Worker real; solo
 * se reemplazan las respuestas del servidor. Modos de red:
 *   ok       responde
 *   offline  navigator.onLine = false
 *   falla    hay Wi-Fi (onLine = true) pero toda petición falla
 *   cuelga   hay Wi-Fi pero ninguna petición responde nunca
 */
const http = require('http')
const fs = require('fs')
const path = require('path')
const { chromium } = require('playwright')

const SRC = path.join(__dirname, '..', 'src')
const USUARIO = 'aaaaaaaa-0000-4000-8000-000000000001'
const PROD = 'bbbbbbbb-0000-4000-8000-000000000001'
const PRES = 'cccccccc-0000-4000-8000-000000000001'
const AREA_VENTA = '22222222-2222-2222-2222-222222222222'
const CLAVE_TOKEN = 'sb-tioqayfuqigkrakxlecx-auth-token'
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' }

let pasados = 0
let fallados = 0
function assert(condicion, mensaje) {
  if (condicion) { console.log(`  ✅ PASÓ: ${mensaje}`); pasados++ }
  else { console.error(`  ❌ FALLÓ: ${mensaje}`); fallados++ }
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
function sesionSupabase(segundos) {
  const exp = Math.floor(Date.now() / 1000) + segundos
  return {
    access_token: `${b64({ alg: 'HS256' })}.${b64({ sub: USUARIO, exp })}.x`,
    refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: exp,
    user: { id: USUARIO, email: 'x@x.com' },
  }
}

// Un "equipo" que ya se usó con internet: shell, credenciales y catálogo guardados.
async function prepararEquipo(navegador, rol) {
  const servidor = http.createServer((req, res) => {
    const archivo = path.join(SRC, decodeURIComponent(req.url.split('?')[0]))
    if (!archivo.startsWith(SRC) || !fs.existsSync(archivo) || fs.statSync(archivo).isDirectory()) { res.writeHead(404); return res.end() }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(archivo)] || 'application/octet-stream' })
    fs.createReadStream(archivo).pipe(res)
  })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${servidor.address().port}`
  const ctx = await navegador.newContext()
  const eq = { ctx, base, pagina: rol === 'admin' ? 'pos.html' : 'cajero-pos.html', red: 'ok', rpc: null, ventas: [], dialogos: [], errores: [] }

  await ctx.route('https://*.supabase.co/**', async (ruta) => {
    const url = ruta.request().url()
    const json = (cuerpo, status = 200) => ruta.fulfill({
      status, contentType: 'application/json', body: JSON.stringify(cuerpo),
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
    })
    if (eq.red === 'cuelga') return
    if (eq.red !== 'ok') return ruta.abort('internetdisconnected')
    if (ruta.request().method() === 'OPTIONS') return json({})
    if (url.includes('/rpc/registrar_venta_pos')) {
      eq.ventas.push(ruta.request().postDataJSON())
      if (eq.rpc === 'respuesta-perdida') return ruta.abort('connectionreset')
      if (eq.rpc === 'cuelga') return
      if (eq.rpc === 'rechaza') return json({ code: 'P0001', message: 'Stock insuficiente' }, 400)
      return json('dddddddd-0000-4000-8000-000000000001')
    }
    if (url.includes('/auth/v1/token')) return json(sesionSupabase(3600))
    if (url.includes('/perfiles')) return json({ rol, nombre_completo: 'Prueba' })
    if (url.includes('/presentaciones')) {
      return json([{ id: PRES, producto_id: PROD, nombre_presentacion: 'Frasco', factor_conversion: 1, precio_venta: 10, usable_en_venta: true,
        productos: { id: PROD, nombre: 'IVERMECTINA', unidad_base: 'unidad', stock_base: 50 } }])
    }
    if (url.includes('v_stock_productos')) return json([{ producto_id: PROD, ubicacion_id: AREA_VENTA, stock_disponible: 50 }])
    return json([])
  })

  const p = eq.p = await ctx.newPage()
  p.on('dialog', (d) => { eq.dialogos.push(d.message()); d.accept() })
  p.on('pageerror', (e) => eq.errores.push(e.message))
  await p.goto(`${base}/index.html`)
  await p.evaluate(async ({ USUARIO, rol, CLAVE_TOKEN, token }) => {
    await navigator.serviceWorker.ready
    await AuthLocal.cachearCredenciales({ user_id: USUARIO, email: 'x@x.com', nombre_completo: 'Prueba', rol, password: 'clave' })
    AuthGuard.guardarSesionLocal({ user_id: USUARIO, email: 'x@x.com', rol, nombre_completo: 'Prueba' })
    localStorage.setItem(CLAVE_TOKEN, JSON.stringify(token))
  }, { USUARIO, rol, CLAVE_TOKEN, token: sesionSupabase(3600) })
  await p.goto(`${base}/${eq.pagina}`)
  await p.waitForSelector('.btn-agregar-carrito', { timeout: 15000 })
  await p.waitForLoadState('networkidle')

  eq.cortar = async (modo) => { eq.red = modo; await ctx.setOffline(modo === 'offline') }
  eq.cerrar = async () => { await ctx.close(); servidor.closeAllConnections(); servidor.close() }
  return eq
}

async function probarApertura(navegador, rol, modo, vencida) {
  const eq = await prepararEquipo(navegador, rol)
  if (vencida) await eq.p.evaluate(([k, t]) => localStorage.setItem(k, JSON.stringify(t)), [CLAVE_TOKEN, sesionSupabase(-3600)])
  await eq.p.goto('about:blank')
  await eq.cortar(modo)
  const inicio = Date.now()
  await eq.p.goto(`${eq.base}/${eq.pagina}`, { waitUntil: 'commit' })
  const abrio = await eq.p.waitForSelector('.btn-agregar-carrito', { timeout: 9000 }).then(() => true, () => false)
  const s = (Date.now() - inicio) / 1000
  assert(abrio && s < 8, `${eq.pagina} abre con red "${modo}" y sesión ${vencida ? 'vencida' : 'vigente'} (${s.toFixed(1)} s)`)
  await eq.cerrar()
}

async function probarLogin(navegador, modo) {
  const eq = await prepararEquipo(navegador, 'vendedor')
  await eq.p.evaluate(() => localStorage.clear())
  await eq.p.goto('about:blank')
  await eq.cortar(modo)
  await eq.p.goto(`${eq.base}/index.html`)
  await eq.p.fill('#email', 'x@x.com')
  await eq.p.fill('#password', 'clave')
  const inicio = Date.now()
  await eq.p.click('#btn-submit')
  const entro = await eq.p.waitForURL(/cajero-home/, { timeout: 15000 }).then(() => true, () => false)
  assert(entro, `Login con red "${modo}" entra con la clave guardada (${((Date.now() - inicio) / 1000).toFixed(1)} s)`)
  await eq.cerrar()
}

const leerCola = (p) => p.evaluate(() => window.CampoAltoDB.sync_queue.toArray())

// preparar(eq) deja la red/servidor en el estado de falla justo antes de cobrar.
async function probarCobro(navegador, rol, nombre, preparar, enviosAntes) {
  const eq = await prepararEquipo(navegador, rol)
  const { p } = eq
  const caso = `${eq.pagina}, ${nombre}`
  await p.click('.btn-agregar-carrito')
  await preparar(eq)
  await p.click('#btn-completar-venta')
  const exito = await p.waitForFunction(() => !document.getElementById('modal-exito').classList.contains('hidden'), null, { timeout: 25000 }).then(() => true, () => false)
  const cola = await leerCola(p)
  assert(exito && cola.length === 1 && eq.dialogos.length === 0, `${caso}: la venta se completa y queda en la cola${eq.dialogos.length ? ' — ' + eq.dialogos.join(' | ') : ''}`)
  if (cola.length === 1) {
    assert(eq.ventas.filter((v) => v.p_origen === 'online').length === enviosAntes, `${caso}: envíos previos al servidor = ${enviosAntes}`)
    const detalle = await p.textContent('#mensaje-exito-detalle')
    assert(/guardó localmente/.test(detalle), `${caso}: avisa que quedó guardada localmente`)
    const ticket = await p.evaluate(() => document.getElementById('ticket-impresion').textContent)
    assert(ticket.toLowerCase().includes(cola[0].local_id.slice(0, 8)), `${caso}: el ticket lleva el número de la venta guardada`)
    if (rol === 'admin') assert(/PENDIENTE DE SINCRONIZAR/.test(ticket), `${caso}: el ticket dice que está pendiente`)
    const stock = await p.evaluate(([a, b]) => window.CampoAltoDB.stock_ubicacion.get([a, b]), [PROD, AREA_VENTA])
    assert(stock.stock_disponible === 49, `${caso}: el stock local baja una sola vez`)

    eq.rpc = null
    await eq.cortar('ok')
    await p.reload()
    const fin = Date.now() + 15000
    let item
    do {
      await p.waitForTimeout(200)
      // Si la recarga interrumpió un envío, la venta queda reservada 5 min por
      // la página anterior (LEASE_MS): aquí se adelanta ese plazo. Con el Web
      // Lock libre no hay otro envío en curso.
      await p.evaluate(() => navigator.locks.request('campo-alto:sync-queue', { ifAvailable: true }, (libre) => libre &&
        window.CampoAltoDB.sync_queue.where('estado').equals('procesando').modify({ lease_hasta: new Date(0).toISOString() })))
      await p.evaluate(() => { window.SyncQueue.procesarCola() })
      item = (await leerCola(p))[0]
    } while (item.estado !== 'sincronizado' && Date.now() < fin)
    const ids = new Set(eq.ventas.map((v) => v.p_local_id))
    assert(item.estado === 'sincronizado' && ids.size === 1 && ids.has(item.local_id) && eq.ventas.at(-1).p_origen === 'offline',
      `${caso}: al volver el internet se envía con el MISMO local_id (el servidor no la duplica)`)
  }
  assert(eq.errores.length === 0, `${caso}: sin errores de JavaScript ${eq.errores.join(' | ')}`)
  await eq.cerrar()
}

async function probarSinSesion(navegador) {
  const eq = await prepararEquipo(navegador, 'vendedor')
  await eq.p.evaluate((k) => localStorage.removeItem(k), CLAVE_TOKEN)
  await eq.p.reload()
  await eq.p.click('.btn-agregar-carrito')
  await eq.p.click('#btn-completar-venta')
  await eq.p.waitForFunction(() => !document.getElementById('modal-exito').classList.contains('hidden'), null, { timeout: 15000 }).catch(() => {})
  const cola = await leerCola(eq.p)
  const detalle = await eq.p.textContent('#mensaje-exito-detalle')
  assert(/vuelve a entrar con internet/.test(detalle), 'Sin sesión: avisa que hay que volver a entrar para enviarla')
  assert(cola.length === 1 && eq.ventas.length === 0, 'Con internet pero sesión abierta sin internet: la venta se guarda en vez de fallar')
  await eq.cerrar()
}

async function probarRechazo(navegador, rol) {
  const eq = await prepararEquipo(navegador, rol)
  eq.rpc = 'rechaza'
  await eq.p.click('.btn-agregar-carrito')
  await eq.p.click('#btn-completar-venta')
  const fin = Date.now() + 10000
  while (eq.dialogos.length === 0 && Date.now() < fin) await eq.p.waitForTimeout(100)
  const cola = await leerCola(eq.p)
  assert(/Stock insuficiente/.test(eq.dialogos[0] || '') && cola.length === 0 && eq.ventas.length === 1,
    `${eq.pagina}: un rechazo real del servidor se muestra y NO se guarda como venta`)
  await eq.cerrar()
}

async function probarBusqueda(navegador) {
  const eq = await prepararEquipo(navegador, 'vendedor')
  await eq.p.fill('#input-busqueda', 'no-existe')
  await eq.p.waitForSelector('.btn-agregar-carrito', { state: 'detached' })
  await eq.p.evaluate(() => cargarCatalogo()).catch(() => eq.p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))))
  await eq.p.waitForTimeout(1500)
  assert(await eq.p.locator('.btn-agregar-carrito').count() === 0, 'Actualizar los productos no borra lo que se está buscando')
  await eq.cerrar()
}

async function main() {
  const navegador = await chromium.launch()
  const casos = []
  for (const rol of ['vendedor', 'admin']) {
    casos.push(
      () => probarApertura(navegador, rol, 'offline', true),
      () => probarApertura(navegador, rol, 'falla', false),
      () => probarApertura(navegador, rol, 'falla', true),
      () => probarApertura(navegador, rol, 'cuelga', false),
      () => probarApertura(navegador, rol, 'cuelga', true),
      () => probarCobro(navegador, rol, 'Wi-Fi sin internet', (eq) => eq.cortar('falla'), 0),
      () => probarCobro(navegador, rol, 'internet que no responde', (eq) => eq.cortar('cuelga'), 0),
      () => probarCobro(navegador, rol, 'respuesta perdida', (eq) => { eq.rpc = 'respuesta-perdida' }, 1),
      () => probarRechazo(navegador, rol),
    )
  }
  casos.push(
    () => probarCobro(navegador, 'vendedor', 'servidor colgado al registrar', (eq) => { eq.rpc = 'cuelga' }, 1),
    () => probarLogin(navegador, 'falla'),
    () => probarLogin(navegador, 'cuelga'),
    () => probarSinSesion(navegador),
    () => probarBusqueda(navegador),
  )
  // De 5 en 5: cada caso tiene su propio contexto y servidor.
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let caso = casos.shift(); caso; caso = casos.shift()) {
      await caso().catch((e) => assert(false, 'Caso interrumpido: ' + e.message.split('\n')[0]))
    }
  }))
  await navegador.close()
  console.log(`RESULTADOS FINAL: ${pasados} Pasados, ${fallados} Fallados.`)
  process.exit(fallados > 0 ? 1 : 0)
}

main().catch((err) => { console.error(err); process.exit(1) })
