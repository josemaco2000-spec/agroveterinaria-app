/**
 * Regresión de INTEGRIDAD: realizar_traslado_inventario no debe crear stock.
 * Ejecución: node tests/integridad-traslado-stock-fantasma.test.js
 *
 * Corre sobre las migraciones REALES: la LÍNEA BASE (hasta la 36) documenta
 * el defecto; el resto (todas, incluida la 37
 * 37_fix_traslado_regularizacion_stock_fantasma.sql) fija el contrato.
 *
 * Problema: cuando el saldo del lote (o del stock sin lote) en Bodega es
 * exactamente 0, la función "regulariza" insertando un ENTRADA_COMPRA por
 * lotes.stock_actual o productos.stock_base. Esos valores son TOTALES de
 * todas las ubicaciones y el traslado no los reduce, así que repetir un
 * traslado ya hecho crea stock de la nada.
 *
 * Contrato que fija esta suite:
 *  1. NUNCA DUPLICAR: la suma del stock por ubicación (Bodega + Área) nunca
 *     supera lo que realmente entró; un traslado sin saldo en origen se
 *     rechaza con "Stock insuficiente".
 *  2. REGULARIZAR LO LEGADO UNA SOLA VEZ: un lote con stock en `lotes` pero
 *     SIN NINGÚN movimiento en ninguna ubicación (dato anterior al Kardex
 *     por ubicación) sí se puede trasladar desde Bodega; se regulariza
 *     exactamente una vez y por su cantidad.
 *  3. NO MEZCLAR CASOS: la condición se evalúa para el lote concreto, o
 *     para el stock sin lote del producto, por separado:
 *       - lo que pase con un lote no habilita regularizar otro lote;
 *       - el stock sin lote legado es stock_base − Σ lotes.stock_actual,
 *         nunca stock_base entero (que incluye lo que está en lotes).
 */
const { crearBase, consultarComo } = require('./helpers/pg-supabase')

let pasados = 0
let fallados = 0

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
const AREA = '22222222-2222-2222-2222-222222222222'
const ADMIN = 'aaaaaaaa-0000-4000-8000-000000000001'

const uno = async (db, sql, params = []) => (await db.query(sql, params)).rows[0]

async function intentar(fn) {
  try {
    return { ok: true, valor: await fn() }
  } catch (e) {
    return { ok: false, error: e }
  }
}

const rechazadoPorStock = (r) => !r.ok && /Stock insuficiente/i.test(r.error.message)

// --- Datos -------------------------------------------------------------
async function altaConRpc(db, nombre, { stock, lote = null }) {
  const r = await consultarComo(db, ADMIN, `SELECT crear_producto_completo(
      p_nombre => $1, p_unidad_base => 'unidad', p_usuario_id => NULL,
      p_stock_base => $2, p_precio_costo => 1, p_precio_venta => 2,
      p_numero_lote => $3, p_fecha_vencimiento => $4::date) AS id`,
    [nombre, stock, lote, lote ? '2030-01-01' : null])
  return r.rows[0].id
}

// Dato LEGADO: existe en productos/lotes pero sin ningún movimiento de
// Kardex (como los registros previos a la migración 11). Se inserta como
// superusuario a propósito: ninguna RPC actual crea datos así.
async function productoLegado(db, nombre, { stockBase }) {
  return (await uno(db, `INSERT INTO productos (nombre, unidad_base, stock_base) VALUES ($1, 'unidad', $2) RETURNING id`,
    [nombre, stockBase])).id
}
async function loteLegado(db, producto, numero, stock) {
  return (await uno(db, `INSERT INTO lotes (producto_id, numero_lote, fecha_vencimiento, stock_inicial, stock_actual)
    VALUES ($1, $2, '2030-06-01', $3, $3) RETURNING id`, [producto, numero, stock])).id
}

const loteDe = async (db, producto, numero) =>
  (await uno(db, `SELECT id FROM lotes WHERE producto_id = $1 AND numero_lote = $2`, [producto, numero])).id

const trasladar = (db, producto, lote, cantidad, { origen = BODEGA, destino = AREA } = {}) => intentar(() => consultarComo(db, ADMIN,
  `SELECT realizar_traslado_inventario(
     p_producto_id => $1::uuid, p_lote_id => $2::uuid,
     p_ubicacion_origen_id => $4::uuid, p_ubicacion_destino_id => $5::uuid,
     p_cantidad_base => $3, p_usuario_id => NULL)`, [producto, lote, cantidad, origen, destino]))

// --- Lecturas ----------------------------------------------------------
// Stock en una ubicación, para un lote concreto o (lote = null) para el stock sin lote.
const saldo = async (db, producto, ubicacion, lote) => Number((await uno(db,
  `SELECT COALESCE(SUM(stock_actual), 0) AS s FROM v_stock_lotes_ubicacion
   WHERE producto_id = $1 AND ubicacion_id = $2 AND lote_id IS NOT DISTINCT FROM $3::uuid`,
  [producto, ubicacion, lote])).s)

// Todo el stock del producto en todas las ubicaciones (lo que el sistema "cree" que hay).
const stockSistema = async (db, producto) => Number((await uno(db,
  `SELECT COALESCE(SUM(stock_actual), 0) AS s FROM v_stock_lotes_ubicacion WHERE producto_id = $1`, [producto])).s)

const regularizaciones = async (db, producto) => Number((await uno(db,
  `SELECT COUNT(*) AS n FROM movimientos_inventario
   WHERE producto_id = $1 AND tipo_movimiento = 'ENTRADA_COMPRA' AND referencia_id IS NULL
     AND created_at IN (SELECT created_at FROM movimientos_inventario
                        WHERE producto_id = $1 AND tipo_movimiento = 'TRASLADO_SALIDA')`, [producto])).n)

// =====================================================================
async function noDuplicar(db) {
  console.log('\n🧪 1. Nunca duplicar stock al repetir traslados')

  // 1a. Con lote
  let p = await altaConRpc(db, 'Con lote', { stock: 100, lote: 'L-A' })
  let l = await loteDe(db, p, 'L-A')
  assert((await trasladar(db, p, l, 100)).ok, '1a. Con lote: el primer traslado de 100 se acepta')
  let r = await trasladar(db, p, l, 100)
  assert(rechazadoPorStock(r), '1a. Con lote: repetir el traslado con Bodega en 0 se rechaza por stock insuficiente')
  assert(await stockSistema(db, p) === 100, '1a. Con lote: el sistema sigue viendo 100 en total (no 200)')

  // 1b. Sin lote
  p = await altaConRpc(db, 'Sin lote', { stock: 100 })
  assert((await trasladar(db, p, null, 100)).ok, '1b. Sin lote: el primer traslado de 100 se acepta')
  r = await trasladar(db, p, null, 100)
  assert(rechazadoPorStock(r), '1b. Sin lote: repetir el traslado con Bodega en 0 se rechaza por stock insuficiente')
  assert(await stockSistema(db, p) === 100, '1b. Sin lote: el sistema sigue viendo 100 en total (no 200)')

  // 1c. Bodega vaciada en dos traslados parciales
  p = await altaConRpc(db, 'Parcial', { stock: 100, lote: 'L-P' })
  l = await loteDe(db, p, 'L-P')
  await trasladar(db, p, l, 60)
  await trasladar(db, p, l, 40)
  r = await trasladar(db, p, l, 1)
  assert(rechazadoPorStock(r), '1c. Tras vaciar Bodega en 60 + 40, trasladar 1 más se rechaza')
  assert(await stockSistema(db, p) === 100, '1c. El total sigue siendo 100')

  // 1d. Mezcla: un producto que SOLO tiene stock en lote no tiene stock sin lote
  p = await altaConRpc(db, 'Solo lote, pedido sin lote', { stock: 100, lote: 'L-M' })
  r = await trasladar(db, p, null, 1)
  assert(rechazadoPorStock(r), '1d. Pedir traslado SIN lote de un producto cuyo stock está todo en un lote se rechaza')
  assert(await stockSistema(db, p) === 100, '1d. No aparece stock sin lote de la nada')

  // 1e. Fuera de Bodega nunca se regulariza: Área de Venta sin saldo → rechazo
  p = await productoLegado(db, 'Legado, origen Área', { stockBase: 25 })
  l = await loteLegado(db, p, 'L-AREA', 25)
  r = await trasladar(db, p, l, 5, { origen: AREA, destino: BODEGA })
  assert(rechazadoPorStock(r), '1e. Desde Área de Venta sin saldo se rechaza (la regularización es solo desde Bodega)')
  assert(await stockSistema(db, p) === 0, '1e. No se crea ningún movimiento')

  // 1f. Un lote de OTRO producto no se puede usar para trasladar
  const otro = await altaConRpc(db, 'Dueño del lote', { stock: 10, lote: 'L-AJENO' })
  const ajeno = await loteDe(db, otro, 'L-AJENO')
  p = await altaConRpc(db, 'Usa lote ajeno', { stock: 10 })
  r = await trasladar(db, p, ajeno, 1)
  assert(!r.ok && /no pertenece a este producto/i.test(r.error.message), '1f. Trasladar con el lote de otro producto se rechaza')
  assert(await stockSistema(db, otro) === 10 && await stockSistema(db, p) === 10, '1f. Ningún producto cambia su stock')
}

// =====================================================================
async function regularizarLegado(db) {
  console.log('\n🧪 2. Conservar la regularización legítima de datos antiguos (una sola vez)')

  // 2a. Lote legado sin movimientos
  let p = await productoLegado(db, 'Legado con lote', { stockBase: 50 })
  let l = await loteLegado(db, p, 'L-OLD', 50)
  let r = await trasladar(db, p, l, 20)
  assert(r.ok, '2a. Lote legado (sin movimientos): trasladar 20 desde Bodega se acepta')
  assert(await saldo(db, p, BODEGA, l) === 30 && await saldo(db, p, AREA, l) === 20, '2a. Queda 30 en Bodega y 20 en Área')
  assert((await trasladar(db, p, l, 30)).ok, '2a. Se puede trasladar el resto (30)')
  r = await trasladar(db, p, l, 1)
  assert(rechazadoPorStock(r), '2a. Una vez regularizado y vaciado, no se vuelve a regularizar')
  assert(await stockSistema(db, p) === 50, '2a. El total del lote legado sigue siendo 50')
  assert(await regularizaciones(db, p) === 1, '2a. Hubo exactamente una regularización')

  // 2b. Stock sin lote legado
  p = await productoLegado(db, 'Legado sin lote', { stockBase: 40 })
  assert((await trasladar(db, p, null, 40)).ok, '2b. Sin lote legado: trasladar 40 desde Bodega se acepta')
  r = await trasladar(db, p, null, 40)
  assert(rechazadoPorStock(r), '2b. Repetirlo se rechaza (ya no es dato legado)')
  assert(await stockSistema(db, p) === 40, '2b. El total sigue siendo 40')
  assert(await regularizaciones(db, p) === 1, '2b. Hubo exactamente una regularización')

  // 2c. Regularización legítima por la cantidad exacta: pedir más de lo legado se rechaza
  //     sin dejar regularización a medias (la transacción entera se revierte).
  p = await productoLegado(db, 'Legado sin lote, pedido excesivo', { stockBase: 12 })
  r = await trasladar(db, p, null, 13)
  assert(rechazadoPorStock(r), '2c. Pedir 13 de un legado de 12 se rechaza')
  assert(await regularizaciones(db, p) === 0 && await stockSistema(db, p) === 0, '2c. El rechazo no deja la regularización registrada')
  assert((await trasladar(db, p, null, 12)).ok, '2c. Después, trasladar los 12 legados se acepta')
}

// =====================================================================
async function noMezclarCasos(db) {
  console.log('\n🧪 3. La condición se evalúa por lote concreto o por stock sin lote, sin mezclar')

  // 3a. Un lote con historial no impide regularizar OTRO lote legado del mismo producto,
  //     y regularizar el legado no reabre el lote con historial.
  const p = await altaConRpc(db, 'Dos lotes', { stock: 100, lote: 'L-NUEVO' })
  const lNuevo = await loteDe(db, p, 'L-NUEVO')
  await db.query(`UPDATE productos SET stock_base = stock_base + 30 WHERE id = $1`, [p])
  const lViejo = await loteLegado(db, p, 'L-VIEJO', 30)
  assert((await trasladar(db, p, lNuevo, 100)).ok, '3a. El lote con historial se traslada completo')
  assert((await trasladar(db, p, lViejo, 30)).ok, '3a. El lote legado del mismo producto sí se regulariza y traslada')
  assert(rechazadoPorStock(await trasladar(db, p, lNuevo, 1)), '3a. El lote con historial, ya vacío en Bodega, no se regulariza')
  assert(rechazadoPorStock(await trasladar(db, p, lViejo, 1)), '3a. El lote legado, ya regularizado y vacío, tampoco')
  assert(await stockSistema(db, p) === 130, '3a. Total del producto: 130 (100 + 30), sin duplicados')

  // 3b. Stock sin lote legado = stock_base − Σ lotes.stock_actual (no stock_base entero)
  const q = await productoLegado(db, 'Legado mixto', { stockBase: 80 })
  const lMixto = await loteLegado(db, q, 'L-MIX', 50) // 50 en lote + 30 sin lote = 80
  assert(rechazadoPorStock(await trasladar(db, q, null, 31)),
    '3b. Sin lote legado: pedir 31 se rechaza (solo hay 30 sin lote; los otros 50 están en el lote)')
  assert((await trasladar(db, q, null, 30)).ok, '3b. Sin lote legado: trasladar 30 se acepta')
  assert((await trasladar(db, q, lMixto, 50)).ok, '3b. El lote legado del mismo producto se traslada aparte (50)')
  assert(await stockSistema(db, q) === 80, '3b. Total del producto: 80, sin mezclar lote y sin lote')
}

async function baseConAdmin(opciones) {
  const db = await crearBase(opciones)
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ('${ADMIN}', 'admin@x');
    INSERT INTO perfiles (id, rol, nombre_completo) VALUES ('${ADMIN}', 'admin', 'Admin')
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol;
  `)
  return db
}

// Documenta el defecto con las migraciones anteriores a la 37.
async function lineaBaseAntesDe37() {
  console.log('\n🧪 LÍNEA BASE (migraciones hasta la 36): documenta el defecto')
  const db = await baseConAdmin({ hasta: 36 })

  let p = await altaConRpc(db, 'Base con lote', { stock: 100, lote: 'L-B' })
  const l = await loteDe(db, p, 'L-B')
  await trasladar(db, p, l, 100)
  assert((await trasladar(db, p, l, 100)).ok && await stockSistema(db, p) === 200,
    'Antes de la 37: repetir el traslado CON lote se acepta y el sistema ve 200 de 100 reales (defecto)')

  p = await altaConRpc(db, 'Base sin lote', { stock: 100 })
  await trasladar(db, p, null, 100)
  assert((await trasladar(db, p, null, 100)).ok && await stockSistema(db, p) === 200,
    'Antes de la 37: repetir el traslado SIN lote se acepta y el sistema ve 200 de 100 reales (defecto)')

  p = await altaConRpc(db, 'Base mezcla', { stock: 100, lote: 'L-BM' })
  assert((await trasladar(db, p, null, 1)).ok && await stockSistema(db, p) > 100,
    'Antes de la 37: un traslado SIN lote de un producto con todo en lotes crea stock sin lote (defecto)')
}

;(async () => {
  console.log('🧱 Integridad: realizar_traslado_inventario no debe crear stock')
  try {
    await lineaBaseAntesDe37()
    const db = await baseConAdmin()
    await noDuplicar(db)
    await regularizarLegado(db)
    await noMezclarCasos(db)
  } catch (e) {
    console.error('Error inesperado en la suite:', e)
    fallados++
  }
  console.log(`\nResultado: ${pasados} pasaron, ${fallados} fallaron`)
  process.exit(fallados > 0 ? 1 : 0)
})()
