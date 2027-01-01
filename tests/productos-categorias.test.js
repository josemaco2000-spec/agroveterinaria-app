/**
 * Pruebas E2E: categorías abiertas al crear productos y alta de productos
 * desde una compra. Supabase se reemplaza por un cliente falso.
 * Ejecución: node tests/productos-categorias.test.js
 */
const http = require('http')
const fs = require('fs')
const path = require('path')
const { chromium } = require('playwright')

const SRC = path.join(__dirname, '..', 'src')
const CAPTURAS = process.env.CAPTURAS // opcional: carpeta donde guardar imágenes
let fallados = 0
function assert(ok, mensaje) {
  console.log(`  ${ok ? '✅ PASÓ' : '❌ FALLÓ'}: ${mensaje}`)
  if (!ok) fallados++
}

const SUPABASE_FALSO = `
window.__llamadas = []
window.__fallarRpc = false
const TABLAS = {
  productos: [{ id: 'p1', nombre: 'Zinc', unidad_base: 'ml', stock_base: 1, categoria: 'Semillas', presentaciones: [{ id: 'x' }], productos_costos: [] },
    { id: 'p2', nombre: 'Avena', unidad_base: 'libra', stock_base: 50, categoria: 'Semillas', presentaciones: [{ id: 'y' }], productos_costos: [] }],
  proveedores: [{ id: 'prov1', nombre: 'Proveedor Uno' }, { id: 'prov2', nombre: 'Proveedor Dos' }],
  compras: [
    { id: 'c1', proveedor_id: 'prov1', proveedores: { nombre: 'Proveedor Uno' }, total: 10, created_at: '2026-01-01T12:00:00Z', anulada_en: null,
      detalle_compras: [{ producto_id: 'p1', cantidad: 1 }, { producto_id: 'p2', cantidad: 0 }] },
    { id: 'c2', proveedor_id: 'prov2', proveedores: { nombre: 'Proveedor Dos' }, total: 0, created_at: '2026-01-02T12:00:00Z', anulada_en: '2026-01-03T12:00:00Z',
      detalle_compras: [{ producto_id: 'p2', cantidad: 3 }] },
  ],
}
window.supabase = { createClient: () => ({
  from: (t) => {
    const r = { data: TABLAS[t] || [], error: null }
    const c = new Proxy({}, { get: (_, m) => m === 'then' ? (ok, ko) => Promise.resolve(r).then(ok, ko) : () => c })
    return c
  },
  rpc: async (nombre, params) => {
    window.__llamadas.push({ nombre, params })
    return window.__fallarRpc ? { data: null, error: { message: 'falla simulada' } } : { data: 'nuevo-id', error: null }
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

async function abrir(navegador, base, pagina, tema = 'dark') {
  const ctx = await navegador.newContext({ serviceWorkers: 'block', viewport: { width: 1366, height: 768 } })
  await ctx.addInitScript((t) => {
    localStorage.setItem('theme', t)
    localStorage.setItem('campo_alto_session', JSON.stringify({ user_id: 'a', email: 'a@x', rol: 'admin', nombre_completo: 'Admin', expira_en: Date.now() + 3600000 }))
  }, tema)
  await ctx.route('**/vendor/supabase.js', (r) => r.fulfill({ contentType: 'application/javascript', body: SUPABASE_FALSO }))
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort())
  const p = await ctx.newPage()
  p.setDefaultTimeout(10000)
  p.errores = []
  p.dialogos = []
  p.on('pageerror', (e) => p.errores.push(e.message))
  p.on('dialog', (d) => { p.dialogos.push(d.message()); return d.accept() })
  await p.goto(`${base}/${pagina}`)
  return p
}

const visible = (p, sel) => p.locator(sel).isVisible()
const foto = (p, nombre) => CAPTURAS && p.screenshot({ path: path.join(CAPTURAS, nombre + '.png') })

async function probarInventario(navegador, base) {
  console.log('\n==> Inventario: categoría abierta')
  const p = await abrir(navegador, base, 'inventario.html')
  const cat = p.locator('#prod-categoria')
  const opciones = p.locator('#prod-categoria-lista [role=option]')
  await p.click('#btn-nuevo-producto')
  await cat.click()
  await opciones.filter({ hasText: 'Semillas' }).waitFor()
  assert(await opciones.count() === 7, 'La lista muestra las 6 básicas y las ya usadas en productos')
  await cat.fill('vacún')
  assert((await opciones.allTextContents()).includes('Vacunas'), 'Filtra sin distinguir mayúsculas ni tildes')
  await cat.fill('VACUNAS')
  assert(await opciones.count() === 1, 'Una categoría existente no se ofrece como nueva')
  await p.keyboard.press('Enter')
  assert(await cat.inputValue() === 'Vacunas', 'Enter reutiliza la existente, sin duplicarla')
  await cat.fill('mascotas <b>')
  await foto(p, 'inventario')
  await opciones.filter({ hasText: 'Agregar categoría' }).click()
  assert(await cat.inputValue() === 'Mascotas b', 'Agrega la nueva sin caracteres de HTML')
  await cat.fill('mascotas')
  await p.keyboard.press('Escape')
  assert(!await visible(p, '#prod-categoria-lista') && await visible(p, '#modal-producto'), 'Escape cierra la lista y no el modal')
  await p.fill('#prod-nombre', 'Collar')
  await p.fill('#prod-stock', '5')
  await p.fill('#prod-lote', 'L1')
  await p.fill('#prod-vencimiento', '2030-01-01')
  await p.fill('#prod-costo', '10')
  await p.click('#btn-guardar')
  await p.waitForFunction(() => window.__llamadas.length === 1)
  const { nombre, params } = await p.evaluate(() => window.__llamadas[0])
  assert(nombre === 'crear_producto_completo' && params.p_categoria === 'Mascotas' && params.p_stock_base === 5, 'Guarda el producto con la categoría nueva')
  assert(p.errores.length === 0, 'Sin errores de JavaScript ' + p.errores.join(' | '))
  await p.context().close()
}

async function probarProveedores(navegador, base) {
  console.log('\n==> Filtros por proveedor')
  const p = await abrir(navegador, base, 'inventario.html')
  const nombres = () => p.locator('#tabla-productos .main').allTextContents().then((t) => t.filter((x) => /Zinc|Avena/.test(x)).join())
  await p.locator('#filtro-proveedor option[value=prov1]').waitFor({ state: 'attached' })
  assert(await p.locator('#filtro-proveedor option').count() === 3, 'Solo ofrece proveedores con compras vigentes')
  await p.selectOption('#filtro-proveedor', 'prov1')
  assert(await nombres() === 'Zinc' && await p.textContent('#total-productos-count') === '1 de 2 productos', 'Muestra solo lo comprado a ese proveedor')
  await p.selectOption('#filtro-proveedor', 'ninguno')
  assert(await nombres() === 'Avena', 'Un renglón retirado o una compra anulada no cuentan')
  await p.click('#btn-limpiar-filtros')
  assert(await p.inputValue('#filtro-proveedor') === '' && await p.textContent('#total-productos-count') === '2 productos', 'Limpiar filtros también lo quita')
  assert(p.errores.length === 0, 'Sin errores de JavaScript ' + p.errores.join(' | '))
  await p.context().close()

  const c = await abrir(navegador, base, 'compras.html')
  await c.locator('#filtro-compras-proveedor option[value=prov2]').waitFor({ state: 'attached' })
  await c.selectOption('#filtro-compras-proveedor', 'prov2')
  assert(await c.locator('#tabla-compras tr').count() === 1 && /Proveedor Dos/.test(await c.textContent('#tabla-compras')), 'Las compras se filtran por proveedor')
  await c.click('#btn-nuevo-compra')
  await c.selectOption('#item-producto-id', 'p2')
  await c.selectOption('#compra-proveedor-id', 'prov1')
  assert(await c.locator('#item-producto-id optgroup').first().locator('option').allTextContents().then((t) => t.join()) === 'Zinc (ml)'
    && await c.locator('#item-producto-id option[value=p2]').count() === 1, 'La compra pone primero los productos del proveedor y conserva los demás')
  assert(await c.inputValue('#item-producto-id') === 'p2', 'Cambiar de proveedor no borra el producto elegido')
  assert(c.errores.length === 0, 'Sin errores de JavaScript ' + c.errores.join(' | '))
  await c.context().close()
}

async function probarCompras(navegador, base) {
  console.log('\n==> Compras: nuevo producto dentro de la compra')
  const p = await abrir(navegador, base, 'compras.html', 'light')
  await p.locator('#item-producto-id option[value=p1]').waitFor({ state: 'attached' })
  for (const id of ['modal-proveedor', 'modal-compra', 'modal-detalle-compra']) {
    const oculto = !await visible(p, '#' + id)
    const desvio = await p.evaluate((i) => {
      const m = document.getElementById(i)
      m.classList.remove('hidden')
      const r = m.firstElementChild.getBoundingClientRect()
      m.classList.add('hidden')
      return Math.max(Math.abs(r.left + r.width / 2 - m.ownerDocument.documentElement.clientWidth / 2), Math.abs(r.top + r.height / 2 - innerHeight / 2))
    }, id)
    assert(oculto && desvio < 12, `${id} inicia oculto y abre centrado`)
  }
  await p.click('#btn-nuevo-compra')
  await p.selectOption('#compra-proveedor-id', 'prov1')
  await p.fill('#compra-no-comprobante', 'FAC-1')
  await foto(p, 'compra')
  await p.click('#btn-nuevo-producto-compra')
  await p.keyboard.press('Escape')
  assert(!await visible(p, '#modal-producto-compra') && await visible(p, '#btn-guardar-compra'), 'Escape cierra solo el producto, no la compra')

  await p.click('#btn-nuevo-producto-compra')
  await p.fill('#nuevo-prod-nombre', 'Alambre')
  await p.fill('#nuevo-prod-categoria', 'ferretería')
  await p.waitForTimeout(CAPTURAS ? 400 : 0)
  await foto(p, 'compra-producto')
  await p.selectOption('#nuevo-prod-unidad', 'unidad')
  await p.fill('#nuevo-prod-costo', '12.5')
  await p.fill('#nuevo-prod-precio', '20')
  await p.evaluate(() => { window.__fallarRpc = true })
  await p.click('#btn-guardar-producto-compra')
  await p.waitForFunction(() => window.__llamadas.length === 1 && !document.getElementById('btn-guardar-producto-compra').disabled)
  assert(await visible(p, '#modal-producto-compra') && p.dialogos.some((d) => /falla simulada/.test(d)) && await p.inputValue('#nuevo-prod-nombre') === 'Alambre',
    'Si falla, avisa y conserva lo escrito')
  await p.evaluate(() => { window.__fallarRpc = false })
  await p.click('#btn-guardar-producto-compra')
  await p.locator('#modal-producto-compra').waitFor({ state: 'hidden' })
  const alta = (await p.evaluate(() => window.__llamadas[1])).params
  assert(alta.p_categoria === 'Ferretería' && alta.p_precio_costo === 12.5 && alta.p_precio_venta === 20, 'Crea el producto con categoría, costo y precio')
  assert(alta.p_stock_base === 0 && alta.p_numero_lote === null, 'Nace con existencia 0 y sin lote (la compra los suma)')
  assert(await p.inputValue('#item-producto-id') === 'nuevo-id' && await p.inputValue('#item-costo') === '12.5', 'Queda elegido en la compra con su costo')
  assert(await p.inputValue('#compra-no-comprobante') === 'FAC-1' && await p.inputValue('#compra-proveedor-id') === 'prov1', 'La compra en curso no se pierde')

  await p.fill('#item-numero-lote', 'L9')
  await p.fill('#item-fecha-vencimiento', '2030-01-01')
  await p.fill('#item-cantidad', '4')
  await p.click('#btn-agregar-item')
  await p.click('#btn-guardar-compra')
  await p.waitForFunction(() => window.__llamadas.length === 3)
  const compra = await p.evaluate(() => window.__llamadas[2])
  assert(compra.nombre === 'registrar_entrada_compra' && compra.params.p_items[0].producto_id === 'nuevo-id' && compra.params.p_items[0].cantidad === 4 && compra.params.p_total === 50,
    'La compra se registra con el producto recién creado')
  assert(p.errores.length === 0, 'Sin errores de JavaScript ' + p.errores.join(' | '))
  await p.context().close()
}

;(async () => {
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${servidor.address().port}`
  const navegador = await chromium.launch()
  try {
    await Promise.all([probarInventario(navegador, base), probarCompras(navegador, base), probarProveedores(navegador, base)])
  } finally {
    await navegador.close()
    servidor.close()
  }
  console.log(fallados ? `\n❌ ${fallados} prueba(s) fallaron` : '\n✅ Todo pasó')
  process.exit(fallados ? 1 : 0)
})().catch((e) => { console.error('❌', e); process.exit(1) })
