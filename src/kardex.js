const { createClient } = window.supabase

const supabaseUrl = 'https://tioqayfuqigkrakxlecx.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRpb3FheWZ1cWlna3Jha3hsZWN4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxNTE5NDksImV4cCI6MjEwMTcyNzk0OX0.HD_36_xe7Ms7_K0hefJ_H3vKx1SPnmvMeML55kcINUI'
const supabase = createClient(supabaseUrl, supabaseKey)

let currentUserId = null

// 1. Guard de Autenticación (Solo Admin)
async function validarAccesoAdmin() {
    const datos = await window.AuthGuard.requireSession(supabase, {
        rolPermitido: 'admin',
        redirectRolInvalido: 'pos.html',
    })
    if (!datos) return

    currentUserId = datos.user_id

    const nombreUsuario = datos.nombre_completo || datos.email
    const userEmail = document.getElementById('user-email') || document.getElementById('admin-email') || document.getElementById('usuario-info')
    if (userEmail) {
        userEmail.textContent = nombreUsuario
    }

    await Promise.all([
        cargarProductosDropdown(),
        cargarMovimientosKardex(),
        cargarTotalLotes().catch(err => console.warn('No se pudo contar los lotes:', err))
    ])
}

// 2. Poblar Dropdown de Productos (filtro de kardex + selector del modal de ajuste)
function poblarDropdownsProductos(productos, selectProd, selectAjusteProd) {
    productos.forEach(prod => {
        if (selectProd) {
            const opt = document.createElement('option')
            opt.value = prod.id
            opt.textContent = prod.activo === false ? `${prod.nombre} (eliminado)` : prod.nombre
            selectProd.appendChild(opt)
        }
        if (selectAjusteProd && prod.activo !== false) {
            const optAjuste = document.createElement('option')
            optAjuste.value = prod.id
            optAjuste.textContent = prod.nombre
            selectAjusteProd.appendChild(optAjuste)
        }
    })
}

// Sin red, no hay ninguna consulta directa a `productos` que funcione --
// como fallback, se arma la lista a partir del catálogo que pos.js ya
// haya sincronizado a IndexedDB (Fase 3). Si esta laptop nunca abrió el
// POS con conexión, la lista queda vacía (no hay de dónde sacarla), pero
// al menos no se pierde la posibilidad de ajustar cuando sí hay algo
// cacheado.
async function cargarProductosDesdeCacheLocal(selectProd, selectAjusteProd) {
    const presentaciones = await window.CampoAltoDB.presentaciones.toArray()
    const vistos = new Map()
    presentaciones.forEach(p => {
        if (p.productos?.id && !vistos.has(p.productos.id)) {
            vistos.set(p.productos.id, p.productos.nombre)
        }
    })
    const productosLocal = [...vistos.entries()]
        .map(([id, nombre]) => ({ id, nombre }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre))
    poblarDropdownsProductos(productosLocal, selectProd, selectAjusteProd)
}

async function cargarProductosDropdown() {
    const selectProd = document.getElementById('filtro-producto')
    const selectAjusteProd = document.getElementById('ajuste-producto')
    if (!selectProd && !selectAjusteProd) return

    try {
        if (!navigator.onLine) throw new Error('offline')

        const { data: productos, error } = await supabase
            .from('productos')
            .select('*')
            .order('nombre', { ascending: true })

        if (error) throw error

        poblarDropdownsProductos(productos, selectProd, selectAjusteProd)
    } catch (err) {
        console.warn("No se pudo cargar productos por red, usando catálogo local si existe:", err)
        await cargarProductosDesdeCacheLocal(selectProd, selectAjusteProd)
    }
}

// Etiqueta, tono y signo de cada tipo de movimiento
const TIPOS_MOVIMIENTO = {
    ENTRADA_COMPRA: ['ENTRADA COMPRA', 'ok', '+'],
    AJUSTE_ENTRADA: ['AJUSTE ENTRADA', 'ok', '+'],
    AJUSTE_POSITIVO: ['AJUSTE ENTRADA', 'ok', '+'],
    TRASLADO_ENTRADA: ['TRASLADO ENTRADA', 'info', '+'],
    TRASLADO_SALIDA: ['TRASLADO SALIDA', 'info', '-'],
    SALIDA_VENTA: ['SALIDA VENTA', 'neutral', '-'],
    AJUSTE_SALIDA: ['AJUSTE SALIDA', 'warn', '-'],
    AJUSTE_NEGATIVO: ['AJUSTE SALIDA', 'warn', '-'],
    MERMA_VENCIDO: ['MERMA / VENCIDO', 'danger', '-'],
    EDICION: ['EDICIÓN', 'neutral', '']
}

async function cargarTotalLotes() {
    const { count, error } = await supabase.from('lotes').select('id', { count: 'exact', head: true })
    if (!error && Number.isFinite(count)) {
        document.getElementById('stat-lotes-activos').textContent = count.toLocaleString('es-GT')
    }
}

// 3. Consultar y Renderizar Movimientos Kardex
async function cargarMovimientosKardex() {
    const tbody = document.getElementById('tabla-kardex')
    const countTag = document.getElementById('registros-count')
    tbody.innerHTML = UI.filasCarga(6)

    try {
        let query = supabase
            .from('movimientos_inventario')
            .select(`
                *,
                productos (
                    id,
                    nombre,
                    unidad_base
                ),
                lotes (
                    id,
                    numero_lote,
                    fecha_vencimiento
                )
            `)
            .order('created_at', { ascending: false })

        // Aplicar Filtros Dinámicos
        const ubicacionId = document.getElementById('filtro-ubicacion')?.value
        const productoId = document.getElementById('filtro-producto')?.value
        const tipoMovimiento = document.getElementById('filtro-tipo')?.value
        const fechaInicio = document.getElementById('fecha-inicio')?.value
        const fechaFin = document.getElementById('fecha-fin')?.value

        if (ubicacionId) {
            query = query.eq('ubicacion_id', ubicacionId)
        }
        if (productoId) {
            query = query.eq('producto_id', productoId)
        }
        if (tipoMovimiento) {
            query = query.eq('tipo_movimiento', tipoMovimiento)
        }
        if (fechaInicio) {
            query = query.gte('created_at', new Date(fechaInicio + 'T00:00:00').toISOString())
        }
        if (fechaFin) {
            query = query.lte('created_at', new Date(fechaFin + 'T23:59:59').toISOString())
        }

        const { data: movimientos, error } = await query

        if (error) throw error

        tbody.innerHTML = ''
        const list = movimientos || []

        if (countTag) {
            countTag.textContent = list.length === 1 ? '1 registro' : `${list.length.toLocaleString('es-GT')} registros`
        }

        if (list.length === 0) {
            tbody.innerHTML = UI.filaVacia(6, 'Sin movimientos', 'No hay registros con estos filtros.', 'kardex')
            actualizarMetricasResumen([])
            return
        }

        actualizarMetricasResumen(list)

        let tbodyHtml = ''
        list.forEach(m => {
            const prod = m.productos
            const lote = m.lotes
            const fechaStr = new Date(m.created_at).toLocaleString('es-GT', { dateStyle: 'medium', timeStyle: 'short' })

            // Las entradas van en verde; las salidas, solo con signo.
            const [etiqueta, tono, signo] = TIPOS_MOVIMIENTO[m.tipo_movimiento] || [UI.esc(m.tipo_movimiento), 'neutral', '']

            const loteDisplay = lote
                ? `<div class="text-ink">${UI.esc(lote.numero_lote)}</div><div class="sub">${lote.fecha_vencimiento ? `Vence ${UI.esc(lote.fecha_vencimiento)}` : 'Sin vencimiento'}</div>`
                : '<span class="text-ink-3">Sin lote</span>'

            const refDisplay = m.observaciones
                ? window.Edicion.escapar(m.observaciones)
                : m.referencia_id
                    ? `Ref. ${UI.esc(m.referencia_id.substring(0, 8))}`
                    : '<span class="text-ink-3">Registro automático</span>'

            tbodyHtml += `
                <tr>
                    <td class="whitespace-nowrap text-ink-2">${fechaStr}</td>
                    <td class="main min-w-[11rem]">${UI.esc(prod?.nombre || 'Producto no encontrado')}</td>
                    <td class="whitespace-nowrap">${loteDisplay}</td>
                    <td><span class="badge badge-${tono}">${etiqueta}</span></td>
                    <td class="num font-medium ${signo === '+' ? 'text-ok' : ''}">${signo}${Number(m.cantidad).toFixed(2)} <span class="sub">${UI.esc(prod?.unidad_base || '')}</span></td>
                    <td class="min-w-[14rem] text-ink-2">${refDisplay}</td>
                </tr>
            `
        })

        tbody.innerHTML = tbodyHtml

    } catch (err) {
        console.error("Error al cargar Kardex:", err)
        tbody.innerHTML = UI.filaError(6, UI.esc(err.message))
    }
}

// 4. Actualizar Tarjetas de Resumen
function actualizarMetricasResumen(movimientos) {
    let entradas = 0
    let salidas = 0
    let mermas = 0

    movimientos.forEach(m => {
        const cant = Number(m.cantidad) || 0
        if (m.tipo_movimiento === 'ENTRADA_COMPRA' || m.tipo_movimiento === 'AJUSTE_ENTRADA') {
            entradas += cant
        } else if (m.tipo_movimiento === 'SALIDA_VENTA') {
            salidas += cant
        } else if (m.tipo_movimiento === 'MERMA_VENCIDO' || m.tipo_movimiento === 'AJUSTE_SALIDA') {
            mermas += cant
        }
    })

    document.getElementById('stat-total-entradas').textContent = entradas.toLocaleString('es-GT')
    document.getElementById('stat-total-salidas').textContent = salidas.toLocaleString('es-GT')
    document.getElementById('stat-total-mermas').textContent = mermas.toLocaleString('es-GT')
}

// Escuchar envío del formulario de filtros
document.getElementById('form-filtros')?.addEventListener('submit', (e) => {
    e.preventDefault()
    cargarMovimientosKardex()
})

// ----------------------------------------------------
// MODAL: REGISTRAR AJUSTE / MERMA DE INVENTARIO
// ----------------------------------------------------
const modalAjuste = document.getElementById('modal-ajuste')
const formAjuste = document.getElementById('form-ajuste')
const selectAjusteProducto = document.getElementById('ajuste-producto')
const selectAjusteUbicacion = document.getElementById('ajuste-ubicacion')
const selectAjusteLote = document.getElementById('ajuste-lote')

function abrirModalAjuste() {
    formAjuste?.reset()
    modalAjuste?.classList.remove('hidden')
    modalAjuste?.classList.add('flex')
    cargarLotesParaAjuste()
}

function cerrarModalAjuste() {
    modalAjuste?.classList.add('hidden')
    modalAjuste?.classList.remove('flex')
}

document.getElementById('btn-abrir-ajuste')?.addEventListener('click', abrirModalAjuste)
document.getElementById('btn-cerrar-ajuste')?.addEventListener('click', cerrarModalAjuste)
document.getElementById('btn-cancelar-ajuste')?.addEventListener('click', cerrarModalAjuste)
modalAjuste?.addEventListener('click', (e) => {
    if (e.target === modalAjuste) cerrarModalAjuste()
})

// Recargar lotes del producto seleccionado (independiente de la ubicación:
// el admin puede sumar/restar de un lote sin importar dónde está su stock
// hoy — la RPC valida disponibilidad real antes de aplicar el ajuste).
async function cargarLotesParaAjuste() {
    if (!selectAjusteLote) return
    selectAjusteLote.innerHTML = '<option value="">Sin lote específico</option>'

    const productoId = selectAjusteProducto?.value
    if (!productoId) return

    try {
        const { data: lotes, error } = await supabase
            .from('lotes')
            .select('id, numero_lote, fecha_vencimiento')
            .eq('producto_id', productoId)
            .order('fecha_vencimiento', { ascending: true })

        if (error) throw error

        lotes?.forEach(l => {
            const opt = document.createElement('option')
            opt.value = l.id
            const vence = l.fecha_vencimiento ? new Date(l.fecha_vencimiento).toLocaleDateString('es-GT') : 'sin vencimiento'
            opt.textContent = `${l.numero_lote} (vence: ${vence})`
            selectAjusteLote.appendChild(opt)
        })
    } catch (err) {
        console.error("Error cargando lotes para ajuste:", err)
    }
}

selectAjusteProducto?.addEventListener('change', cargarLotesParaAjuste)

formAjuste?.addEventListener('submit', async (e) => {
    e.preventDefault()

    const btnGuardar = document.getElementById('btn-guardar-ajuste')
    const textoOriginal = btnGuardar.textContent
    btnGuardar.textContent = 'Guardando…'
    btnGuardar.disabled = true

    const productoId = selectAjusteProducto.value
    const ubicacionId = selectAjusteUbicacion.value
    const loteId = selectAjusteLote.value || null
    const tipoMovimiento = formAjuste.querySelector('input[name="ajuste-tipo"]:checked')?.value
    const cantidad = parseFloat(document.getElementById('ajuste-cantidad').value)
    const observaciones = document.getElementById('ajuste-observaciones').value.trim() || null

    try {
        if (!navigator.onLine) {
            // Sin red: encolar el ajuste (ver sync-queue.js, Fase 4) en vez
            // de fallar. El servidor vuelve a validar el stock disponible
            // al sincronizar -- si para entonces ya no alcanza, el ajuste
            // cae en movimientos_offline_fallidos para que el admin lo
            // revise, en vez de perderse o registrarse igual sin validar.
            await window.SyncQueue.encolar('ajuste_inventario', {
                producto_id: productoId,
                ubicacion_id: ubicacionId,
                tipo_movimiento: tipoMovimiento,
                cantidad: cantidad,
                lote_id: loteId,
                observaciones: observaciones
            })

            cerrarModalAjuste()
            UI.aviso('Sin conexión: el ajuste se guardó localmente y se sincronizará automáticamente al recuperar internet.')
            return
        }

        const { error } = await supabase.rpc('registrar_ajuste_inventario', {
            p_producto_id: productoId,
            p_ubicacion_id: ubicacionId,
            p_tipo_movimiento: tipoMovimiento,
            p_cantidad: cantidad,
            p_usuario_id: currentUserId,
            p_lote_id: loteId,
            p_observaciones: observaciones
        })

        if (error) throw error

        cerrarModalAjuste()
        UI.aviso('Ajuste registrado.')
        await cargarMovimientosKardex()
    } catch (err) {
        console.error("Error al registrar ajuste de inventario:", err)
        alert("Error al registrar el ajuste: " + (err.message || err))
    } finally {
        btnGuardar.textContent = textoOriginal
        btnGuardar.disabled = false
    }
})

window.addEventListener('sync-queue:completado', async ({ detail }) => {
    if (detail.procesadas > 0) {
        UI.aviso(`Sincronización: ${detail.procesadas} venta(s) o ajuste(s) guardado(s) en la nube.`)
    }
    if (detail.fallidasDefinitivas > 0) {
        alert(`${detail.fallidasDefinitivas} operación(es) offline NO se pudieron sincronizar (requieren revisión del administrador).`)
    }
    await cargarMovimientosKardex()
})

// Logout
document.getElementById('btn-logout')?.addEventListener('click', async () => {
    await window.AuthGuard.cerrarSesion(supabase)
    window.location.href = 'index.html'
})

// Inicializar
validarAccesoAdmin()
