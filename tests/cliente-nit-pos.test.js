/**
 * Pruebas E2E: NIT y nombre abiertos al cobrar (buscar o registrar), en los
 * dos POS, con y sin internet. Supabase se reemplaza por un cliente falso.
 * Ejecución: node tests/cliente-nit-pos.test.js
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

// Tablas en memoria (localStorage no: cada página empieza de cero).
const SUPABASE_FALSO = `
window.__log = []
window.__sesion = true
window.__errorInsert = null
const prod = { id: 'p1', nombre: 'Concentrado', unidad_base: 'unidad', stock_base: 1000, categoria: 'Alimentos' }
window.__tablas = {
  clientes: [
    { id: 'c1', nombre: 'Juan Pérez', nit: '1234567-8', limite_credito: 500, saldo_actual: 100 },
    { id: 'c2', nombre: 'Ana López', nit: 'CF', limite_credito: 0, saldo_actual: 0 },
    { id: 'c4', nombre: 'Beto Díaz', nit: null, limite_credito: 1000, saldo_actual: 0 },
    { id: 'c5', nombre: 'Caro Ruiz', nit: '', limite_credito: 0, saldo_actual: 0 },
    { id: 'c6', nombre: 'Dora Gil', nit: 'C/F', limite_credito: 0, saldo_actual: 0 },
    { id: 'c3', nombre: 'Finca <b>Sur</b>', nit: '998877K', limite_credito: 0, saldo_actual: 0 },
  ],
  presentaciones: [{ id: 'uni', producto_id: 'p1', nombre_presentacion: 'Bolsa', factor_conversion: 1, precio_venta: 75, productos: prod }],
  v_stock_productos_ubicacion: [{ producto_id: 'p1', ubicacion_id: '${AREA}', stock_disponible: 1000 }],
  fincas: [], v_stock_lotes_ubicacion: [], ventas: [], perfiles: [],
}
window.supabase = { createClient: () => ({
  from: (t) => {
    let filas = window.__tablas[t] || []
    let error = null
    const c = {
      insert: (f) => { window.__log.push({ op: 'insert', t, f }); if (window.__errorInsert) error = { message: window.__errorInsert }; else { window.__tablas[t].push(...f); filas = f } return c },
      upsert: (f, o) => { window.__log.push({ op: 'upsert', t, f, o }); return c },
      in: (col, v) => { filas = filas.filter((x) => v.includes(x[col])); return c },
      eq: (col, v) => { filas = filas.filter((x) => x[col] === v); return c },
      single: () => Promise.resolve({ data: error ? null : structuredClone(filas[0] || null), error }),
      maybeSingle: () => c.single(),
      then: (ok, ko) => Promise.resolve({ data: error ? null : structuredClone(filas), error }).then(ok, ko),
    }
    for (const m of ['select', 'order', 'gt', 'limit']) c[m] = () => c
    return c
  },
  rpc: async (n, p) => {
    window.__log.push({ op: 'rpc', n, p: structuredClone(p) })
    if (n === 'completar_nit_cliente') {
      if (window.__errorNit) return { data: null, error: window.__errorNit }
      const c = window.__tablas.clientes.find((x) => x.id === p.p_cliente_id)
      c.nit = p.p_nit
      return { data: structuredClone(c), error: null }
    }
    return { data: crypto.randomUUID(), error: null }
  },
  auth: { getSession: async () => ({ data: { session: window.__sesion ? { user: { id: 'u', email: 'u@x' } } : null } }), signOut: async () => ({}) },
}) }`
const SEMBRAR = '<!doctype html><p>ok</p>'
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
  const ctx = await navegador.newContext({ serviceWorkers: 'block', viewport: { width: 1366, height: 900 } })
  await ctx.addInitScript(() => {
    window.__online = true
    Object.defineProperty(Navigator.prototype, 'onLine', { get: () => window.__online })
  })
  await ctx.route('**/vendor/supabase.js', (r) => r.fulfill({ contentType: 'application/javascript', body: SUPABASE_FALSO }))
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort())
  const p = await ctx.newPage()
  p.setDefaultTimeout(10000)
  const errores = []
  const avisos = []
  let rechazar = false
  p.on('pageerror', (e) => errores.push(e.message))
  p.on('dialog', (d) => { avisos.push(d.message()); return d.type() === 'confirm' && rechazar ? d.dismiss() : d.accept() })
  await p.goto(`${base}/sembrar`)
  await p.evaluate((rol) => localStorage.setItem('campo_alto_session', JSON.stringify({ user_id: 'u', email: 'u@x', rol, nombre_completo: 'Prueba', expira_en: Date.now() + 3600000 })), rol)
  await p.goto(`${base}/${pagina}`)
  await p.locator('.btn-agregar-carrito').waitFor()

  const nit = p.locator('#input-nit')
  const nombre = p.locator('#input-cliente')
  const estado = () => p.locator('#cliente-estado').innerText()
  const opciones = p.locator('#cliente-sugerencias [role=option]')
  const log = (f) => p.evaluate((f) => window.__log.filter((l) => l.n === f || (l.op + ':' + l.t) === f), f)
  const pagar = async (esperaExito = true) => {
    await p.click('#btn-completar-venta')
    if (!esperaExito) return p.waitForFunction(() => !document.getElementById('btn-completar-venta').disabled)
    await p.locator('#modal-exito').waitFor()
    const ticket = await p.evaluate(() => document.getElementById('ticket-impresion').textContent)
    await p.click('#btn-nueva-venta')
    return ticket
  }
  const ultimaVenta = async () => (await log('registrar_venta_pos')).at(-1).p
  const agregar = () => p.click('.btn-agregar-carrito')

  // --- Buscar ---
  await nit.fill('4567')
  ok(await opciones.count() === 1 && /Juan Pérez/.test(await opciones.first().innerText()), 'Busca por parte del NIT')
  await nombre.fill('lopez')
  ok(await opciones.count() === 1 && /Ana López/.test(await opciones.first().innerText()), 'Busca por nombre sin importar tildes')
  if (CAPTURAS) await p.screenshot({ path: path.join(CAPTURAS, 'nit-busca-' + pagina + '.png') })
  await nombre.fill('sur')
  ok(await p.locator('#cliente-sugerencias b').count() === 0, 'Un nombre con HTML se muestra como texto')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Enter')
  ok(await nit.inputValue() === '998877K', 'Se elige con el teclado y llena el NIT')

  await nit.fill('12345678')
  ok(await nombre.inputValue() === '', 'Al escribir otro NIT se borra el nombre del cliente anterior')
  await p.keyboard.press('Tab')
  ok(await nombre.inputValue() === 'Juan Pérez' && /registrado/.test(await estado()), 'Un NIT registrado, aun sin guion, trae al cliente')
  ok(await p.locator('#badge-credito-cliente').isVisible(), 'Muestra su crédito')
  await agregar()
  let ticket = await pagar()
  ok((await ultimaVenta()).p_cliente_id === 'c1' && /Juan Pérez \(NIT: 1234567-8\)/.test(ticket), 'La venta y el ticket llevan al cliente registrado')
  ok(await nit.inputValue() === '' && await nombre.inputValue() === '', 'La siguiente venta empieza sin cliente')

  // --- Consumidor final ---
  await agregar()
  ticket = await pagar()
  ok((await ultimaVenta()).p_cliente_id === null && /Consumidor Final/.test(ticket), 'Vacío = Consumidor Final')
  await nit.fill('C/F')
  await agregar()
  await pagar()
  ok((await ultimaVenta()).p_cliente_id === null && (await log('insert:clientes')).length === 0, '"C/F" también, sin registrar nada')

  // --- Registrar ---
  await agregar()
  const antes = (await log('registrar_venta_pos')).length
  await nit.fill('5544332-1')
  await pagar(false)
  ok(/escribe también el nombre/.test(avisos.at(-1)), 'NIT nuevo sin nombre: lo pide')
  await nit.fill('55X4')
  await nombre.fill('Pedro Nuevo')
  await pagar(false)
  ok(/solo lleva números/.test(avisos.at(-1)), 'NIT mal escrito: avisa')
  await nit.fill('5544332-1')
  ok(/Cliente nuevo/.test(await estado()), 'Avisa que se registrará al cobrar')
  if (CAPTURAS) await p.locator('#cliente-estado').scrollIntoViewIfNeeded().then(() => p.screenshot({ path: path.join(CAPTURAS, 'nit-nuevo-' + pagina + '.png') }))
  await p.evaluate(() => { window.__errorInsert = 'sin permiso' })
  await pagar(false)
  ok(/No se pudo registrar el cliente/.test(avisos.at(-1)) && (await log('registrar_venta_pos')).length === antes, 'Si falla el registro, avisa y no vende a nombre de CF')
  await p.evaluate(() => { window.__errorInsert = null; window.__log = window.__log.filter((l) => l.op !== 'insert') })
  ticket = await pagar()
  let altas = await log('insert:clientes')
  ok(altas.length === 1 && altas[0].f[0].nit === '5544332-1' && altas[0].f[0].nombre === 'Pedro Nuevo', 'Registra al cliente con su NIT')
  ok((await ultimaVenta()).p_cliente_id === altas[0].f[0].id && /Pedro Nuevo \(NIT: 5544332-1\)/.test(ticket), 'La venta y el ticket llevan el NIT nuevo')
  await nit.fill('55443321')
  await p.keyboard.press('Tab')
  ok(await nombre.inputValue() === 'Pedro Nuevo', 'En la siguiente venta ya aparece al buscarlo')
  await agregar()
  await pagar()
  ok((await log('insert:clientes')).length === 1, 'No se registra dos veces')

  // --- Registrado mientras tanto por otro dispositivo ---
  await p.evaluate(() => window.__tablas.clientes.push({ id: 'c9', nombre: 'Otro Equipo', nit: '7766554', limite_credito: 0, saldo_actual: 0 }))
  await nit.fill('776655-4')
  await nombre.fill('Otro')
  await agregar()
  await pagar()
  ok((await ultimaVenta()).p_cliente_id === 'c9' && (await log('insert:clientes')).length === 1, 'Si otro equipo ya registró ese NIT, usa ese cliente')

  // --- Cliente registrado sin NIT: se le agrega a él ---
  const altasAntes = (await log('insert:clientes')).length
  await nombre.fill('ana lopez')
  await p.keyboard.press('Tab')
  await nit.fill('4455667')
  ok(await nombre.inputValue() === 'Ana López' && /se le agregará 4455667/.test(await estado()), 'Cliente sin NIT: al escribirlo conserva el nombre y avisa')
  if (CAPTURAS) await p.locator('#cliente-estado').scrollIntoViewIfNeeded().then(() => p.screenshot({ path: path.join(CAPTURAS, 'nit-completar-' + pagina + '.png') }))
  await agregar()
  rechazar = true
  let ventas = (await log('registrar_venta_pos')).length
  await pagar(false)
  ok((await log('completar_nit_cliente')).length === 0 && (await log('registrar_venta_pos')).length === ventas && /No se agregó el NIT/.test(avisos.at(-1)), 'Si no se confirma, no toca al cliente ni vende')
  rechazar = false
  await p.evaluate(() => { window.__errorNit = { code: 'PGRST202', message: 'x' } })
  await pagar(false)
  ok(/migración 39/.test(avisos.at(-1)) && (await log('registrar_venta_pos')).length === ventas, 'Sin la migración 39 lo dice y no vende a medias')
  await p.evaluate(() => { window.__errorNit = null; window.__log = window.__log.filter((l) => l.n !== 'completar_nit_cliente') })
  ticket = await pagar()
  const nits = await log('completar_nit_cliente')
  ok(nits.length === 1 && nits[0].p.p_cliente_id === 'c2' && nits[0].p.p_nit === '4455667' && (await log('insert:clientes')).length === altasAntes, 'Agrega el NIT al mismo cliente, sin crear otro')
  ok((await ultimaVenta()).p_cliente_id === 'c2' && /Ana López \(NIT: 4455667\)/.test(ticket), 'La venta y el ticket llevan su NIT')
  await nit.fill('445566-7')
  await p.keyboard.press('Tab')
  ok(await nombre.inputValue() === 'Ana López', 'Desde entonces se le encuentra por el NIT')

  // Primero el NIT y luego el cliente de la lista, a crédito.
  await nit.fill('')
  await nombre.fill('')
  await nit.fill('7000001')
  await nombre.fill('beto')
  await opciones.first().click()
  ok(await nit.inputValue() === '7000001', 'Al elegirlo de la lista conserva el NIT ya escrito')
  await p.click('[data-tipo="CREDITO"]')
  await nit.fill('7000002')
  await agregar()
  ticket = await pagar()
  ok((await ultimaVenta()).p_cliente_id === 'c4' && (await ultimaVenta()).p_tipo_pago === 'CREDITO', 'Escribir el NIT no cambia una venta a crédito')

  ok(/Pago:\s*CREDITO/.test(ticket), 'El ticket de esa venta dice crédito')
  await agregar()
  ticket = await pagar()
  ok((await ultimaVenta()).p_tipo_pago === 'EFECTIVO' && /Pago:\s*EFECTIVO/.test(ticket), 'La siguiente venta regresa sola a Efectivo')
  if (rol === 'vendedor') {
    const activo = () => p.locator('.btn-pago-opt.bg-emerald-600').evaluateAll((b) => b.map((x) => x.dataset.tipo).join())
    await p.click('[data-tipo="TRANSFERENCIA"]')
    const marcado = await activo()
    await agregar()
    await pagar()
    ok(marcado === 'TRANSFERENCIA' && (await ultimaVenta()).p_tipo_pago === 'TRANSFERENCIA' && await activo() === 'EFECTIVO', 'Tras una transferencia, el botón marcado vuelve a ser Efectivo')
    await p.evaluate(() => { window.__online = false })
    await nombre.fill('beto')
    await opciones.first().click()
    await p.click('[data-tipo="CREDITO"]')
    await agregar()
    ticket = await pagar()
    ok(/Pago:\s*CREDITO/.test(ticket) && await activo() === 'EFECTIVO', 'Sin internet también regresa a Efectivo')
    await p.evaluate(async () => { await window.CampoAltoDB.sync_queue.clear(); window.__online = true })
  }

  // El NIT escrito es de otro cliente registrado.
  await nombre.fill('caro ruiz')
  await p.keyboard.press('Tab')
  await nit.fill('12345678')
  await p.keyboard.press('Tab')
  ok(await nombre.inputValue() === 'Juan Pérez', 'Si el NIT ya es de otro cliente, cambia a ese cliente')
  await p.evaluate(() => window.__tablas.clientes.push({ id: 'c10', nombre: 'Dueño Remoto', nit: '8080808', limite_credito: 0, saldo_actual: 0 }))
  await nit.fill('')
  await nombre.fill('caro ruiz')
  await nit.fill('8080808')
  await agregar()
  ventas = (await log('registrar_venta_pos')).length
  await pagar(false)
  ok(/a nombre de "Dueño Remoto"/.test(avisos.at(-1)) && (await log('registrar_venta_pos')).length === ventas && await nombre.inputValue() === 'Dueño Remoto', 'Si otro equipo lo registró a otro nombre, avisa antes de cobrar')
  await pagar()

  // --- Sin internet ---
  await p.evaluate(() => { window.__online = false })
  for (let i = 0; i < 2; i++) {
    await nit.fill('3332221')
    await p.keyboard.press('Tab')
    if (i === 0) await nombre.fill('Cliente Sin Red')
    await agregar()
    ticket = await pagar()
  }
  const cola = await p.evaluate(() => window.CampoAltoDB.sync_queue.toArray())
  const [v1, v2] = cola.map((c) => c.payload)
  ok(/Cliente Sin Red \(NIT: 3332221\)/.test(ticket) && v1.cliente_nuevo.nit === '3332221' && v1.cliente_id === v1.cliente_nuevo.id, 'Sin internet: el ticket y la venta en cola llevan el NIT nuevo')
  ok(v2.cliente_id === v1.cliente_id, 'Sin internet: la segunda venta reutiliza al mismo cliente')
  await p.evaluate(() => { window.__log = []; window.__sesion = true; window.__online = true; return window.SyncQueue.procesarCola() })
  const orden = await p.evaluate(() => window.__log.filter((l) => l.op !== 'insert').map((l) => l.op))
  const subido = (await log('upsert:clientes'))[0]
  ok(orden.join() === 'upsert,rpc,upsert,rpc' && subido.f[0].id === v1.cliente_id && subido.o.ignoreDuplicates === true, 'Al volver la red sube primero al cliente y luego la venta')

  // --- Sin internet, NIT a un cliente que ya existía ---
  const sinRed = async (quien, suNit) => {
    await p.evaluate(() => { window.__online = false })
    await nombre.fill(quien)
    await p.keyboard.press('Tab')
    await nit.fill(suNit)
    await agregar()
    const t = await pagar()
    await p.evaluate(() => { window.__log = []; window.__online = true })
    return t
  }
  const local = (id) => p.evaluate((id) => window.CampoAltoDB.clientes.get(id), id)
  ticket = await sinRed('Caro Ruiz', '6000001')
  ok(/Caro Ruiz \(NIT: 6000001\)/.test(ticket) && (await local('c5')).nit_pendiente === true, 'Sin internet: el ticket lleva el NIT agregado')
  await p.evaluate(() => window.SyncCatalogo.sincronizarCatalogo(window.supabase.createClient()))
  ok((await local('c5')).nit === '6000001', 'Actualizar el catálogo no borra el NIT que aún no sube')
  await p.evaluate(() => { window.__errorNit = { message: 'Failed to fetch' }; return window.SyncQueue.procesarCola() })
  ok((await log('registrar_venta_pos')).length === 0, 'Si se corta la red al subir el NIT, la venta espera')
  await p.evaluate(() => { window.__errorNit = null; window.__log = []; return window.SyncQueue.procesarCola() })
  ok((await p.evaluate(() => window.__log.filter((l) => l.op === 'rpc').map((l) => l.n))).join() === 'completar_nit_cliente,registrar_venta_pos' && !(await local('c5')).nit_pendiente, 'Al volver la red sube el NIT y luego la venta')
  await sinRed('Dora Gil', '6000002')
  await p.evaluate(() => { window.__errorNit = { code: 'P0001', message: 'Ese NIT ya está registrado' }; return window.SyncQueue.procesarCola() })
  ok((await ultimaVenta()).p_cliente_id === 'c6' && (await local('c6')).nit !== '6000002', 'Si el servidor rechaza el NIT, la venta no se pierde')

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
