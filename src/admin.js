const { createClient } = window.supabase

const supabaseUrl = 'https://tioqayfuqigkrakxlecx.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRpb3FheWZ1cWlna3Jha3hsZWN4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxNTE5NDksImV4cCI6MjEwMTcyNzk0OX0.HD_36_xe7Ms7_K0hefJ_H3vKx1SPnmvMeML55kcINUI'
const supabase = createClient(supabaseUrl, supabaseKey)

// Estado Global
let todasLasVentas = []
let todasLasCompras = []

// 1. Guard de Autenticación y Verificación de Rol Admin
async function validarAccesoAdmin() {
    const datos = await window.AuthGuard.requireSession(supabase, {
        rolPermitido: 'admin',
        redirectRolInvalido: 'pos.html',
        alertaRolInvalido: 'Acceso denegado. Área exclusiva para administración.',
    })
    if (!datos) return

    // Mostrar nombre del usuario e iniciales
    const nombreUsuario = datos.nombre_completo || datos.email || 'Usuario'
    const userInfoEl = document.getElementById('usuario-info') || document.getElementById('user-email') || document.getElementById('admin-email')
    if (userInfoEl) userInfoEl.textContent = nombreUsuario

    const avatarInitialsEl = document.getElementById('user-avatar-initials')
    if (avatarInitialsEl && nombreUsuario) {
        const partes = nombreUsuario.trim().split(' ')
        const iniciales = partes.length >= 2
            ? (partes[0][0] + partes[1][0]).toUpperCase()
            : nombreUsuario.substring(0, 2).toUpperCase()
        avatarInitialsEl.textContent = iniciales
    }

    document.getElementById('tabla-ventas-recientes').innerHTML = UI.filasCarga(6)

    // Cargar información inicial de Ventas, Compras y Stock
    await Promise.all([
        cargarVentasYGanancias(),
        cargarCompras(),
        cargarAlertaStockBajo(),
        cargarCuentasPorCobrar(),
        cargarVentasOfflineFallidas(),
        cargarAjustesOfflineFallidos()
    ])
}

// 2. Cargar Ventas
async function cargarVentasYGanancias() {
    try {
        const { data: ventasData, error } = await window.Conexion.leerTodo(() => supabase
            .from('ventas')
            .select(`
                *,
                detalle_ventas (
                    id,
                    cantidad,
                    subtotal,
                    costo_unitario,
                    presentaciones (
                        id,
                        nombre_presentacion,
                        factor_conversion,
                        precio_venta,
                        productos (
                            id,
                            nombre,
                            es_afecto_iva,
                            productos_costos (
                                precio_costo
                            )
                        )
                    )
                )
            `)
            .order('fecha_venta', { ascending: false })
            .order('id'))

        if (error) throw error

        todasLasVentas = (ventasData || []).filter(v => !v.anulada_en)
        procesarYRenderizarDashboard()

    } catch (err) {
        console.error("Error al cargar ventas:", err)
        document.getElementById('tabla-ventas-recientes').innerHTML = UI.filaError(6, 'Revisa la conexión y recarga la página.')
    }
}

// 3. Cargar Compras
async function cargarCompras() {
    try {
        const { data: comprasData, error } = await window.Conexion.leerTodo(() => supabase
            .from('compras')
            .select(`
                *,
                proveedores (
                    nombre,
                    nit
                )
            `)
            .order('created_at', { ascending: false })
            .order('id'))

        if (error) throw error

        todasLasCompras = (comprasData || []).filter(c => !c.anulada_en)
        procesarYRenderizarDashboard()
    } catch (err) {
        // Sin este aviso, las compras y el IVA se leerían como Q0.00.
        console.error("Error al cargar compras:", err)
        UI.aviso('No se pudieron consultar las compras: ese total y el IVA no las incluyen.', 'error')
    }
}

// 4. Cálculo de Costo y Ganancia Neta por Venta con Snapshot
function calcularMetricasVenta(venta) {
    let costoTotalVenta = 0
    let cantidadItemsTotal = 0
    let subtotalAfectoIva = 0

    if (venta.detalle_ventas && Array.isArray(venta.detalle_ventas)) {
        venta.detalle_ventas.forEach(det => {
            const cant = Number(det.cantidad) || 0
            const subtotalRenglon = Number(det.subtotal) || 0
            cantidadItemsTotal += cant

            const pres = det.presentaciones
            const prod = pres?.productos
            const esAfecto = prod?.es_afecto_iva !== false

            if (esAfecto) {
                subtotalAfectoIva += subtotalRenglon
            }

            // Snapshot histórico si existe en detalle_ventas
            if (det.costo_unitario !== undefined && det.costo_unitario !== null && Number(det.costo_unitario) > 0) {
                costoTotalVenta += (cant * Number(det.costo_unitario))
            } else if (pres) {
                const factor = Number(pres.factor_conversion) || 1
                const costoObj = Array.isArray(prod?.productos_costos)
                    ? prod.productos_costos[0]
                    : prod?.productos_costos
                const precioCostoBase = Number(costoObj?.precio_costo) || 0
                costoTotalVenta += (cant * factor * precioCostoBase)
            }
        })
    }

    const totalVenta = Number(venta.total) || 0
    const gananciaNetaVenta = totalVenta - costoTotalVenta

    return {
        totalVenta,
        costoTotalVenta,
        gananciaNetaVenta,
        cantidadItemsTotal,
        subtotalAfectoIva
    }
}

// 5. Filtrado por Rango de Fechas
function filtrarPorRango(items, campoFecha, rango) {
    const ahora = new Date()
    const inicioHoy = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate())

    if (rango === 'hoy') {
        return items.filter(v => new Date(v[campoFecha]) >= inicioHoy)
    }
    if (rango === 'semana') {
        const hace7Dias = new Date(ahora.getTime() - (7 * 24 * 60 * 60 * 1000))
        return items.filter(v => new Date(v[campoFecha]) >= hace7Dias)
    }
    if (rango === 'mes') {
        const inicioMes = new Date(ahora.getFullYear(), ahora.getMonth(), 1)
        return items.filter(v => new Date(v[campoFecha]) >= inicioMes)
    }
    return items
}

// 6. Procesar Métricas Globales y Renderizar Interfaz
function procesarYRenderizarDashboard() {
    const selectRango = document.getElementById('select-rango')
    const rangoSeleccionado = selectRango?.value || 'hoy'

    const ventasFiltradas = filtrarPorRango(todasLasVentas, 'fecha_venta', rangoSeleccionado)
    const comprasFiltradas = filtrarPorRango(todasLasCompras, 'created_at', rangoSeleccionado)

    let acumuladoVentas = 0
    let acumuladoCostos = 0
    let acumuladoGanancia = 0
    let acumuladoVentasAfectas = 0

    const ventasProcesadas = ventasFiltradas.map(venta => {
        const metricas = calcularMetricasVenta(venta)
        acumuladoVentas += metricas.totalVenta
        acumuladoCostos += metricas.costoTotalVenta
        acumuladoGanancia += metricas.gananciaNetaVenta
        acumuladoVentasAfectas += metricas.subtotalAfectoIva

        return {
            ...venta,
            metricas
        }
    })

    const margenPorcentaje = acumuladoVentas > 0
        ? ((acumuladoGanancia / acumuladoVentas) * 100)
        : 0

    // KPI Header Cards
    const statVentasEl = document.getElementById('stat-ventas')
    const statVentasSubEl = document.getElementById('stat-ventas-sub')
    const statGananciaEl = document.getElementById('stat-ganancia')
    const statGananciaSubEl = document.getElementById('stat-ganancia-sub')
    const statFacturasEl = document.getElementById('stat-facturas')
    const statFacturasSubEl = document.getElementById('stat-facturas-sub')

    if (statVentasEl) statVentasEl.textContent = `Q${acumuladoVentas.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    if (statVentasSubEl) statVentasSubEl.textContent = `${ventasFiltradas.length} venta${ventasFiltradas.length === 1 ? '' : 's'}`

    if (statGananciaEl) statGananciaEl.textContent = `Q${acumuladoGanancia.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    if (statGananciaSubEl) statGananciaSubEl.textContent = `Margen de ${margenPorcentaje.toFixed(1)}%`

    const pendientesCount = todasLasVentas.filter(v => v.estado_factura === 'pendiente').length
    if (statFacturasEl) statFacturasEl.textContent = pendientesCount
    if (statFacturasSubEl) statFacturasSubEl.textContent = pendientesCount ? 'Falta emitir la factura en la SAT' : 'Todo facturado'

    const countTag = document.getElementById('ventas-count-tag')
    if (countTag) countTag.textContent = ventasFiltradas.length > 15 ? `15 de ${ventasFiltradas.length} ventas del período` : `${ventasFiltradas.length} venta${ventasFiltradas.length === 1 ? '' : 's'} en el período`

    // --- VISTA 1: GANANCIAS REALES ---
    const elGanVentas = document.getElementById('rep-ganancias-ventas')
    const elGanCostos = document.getElementById('rep-ganancias-costos')
    const elGanUtilidad = document.getElementById('rep-ganancias-utilidad')
    if (elGanVentas) elGanVentas.textContent = `${UI.dinero(acumuladoVentas)}`
    if (elGanCostos) elGanCostos.textContent = `${UI.dinero(acumuladoCostos)}`
    if (elGanUtilidad) elGanUtilidad.textContent = `${UI.dinero(acumuladoGanancia)} (${margenPorcentaje.toFixed(1)}%)`

    // --- VISTA 2: COMPRAS & SURTIDO ---
    let totalCompras = 0
    comprasFiltradas.forEach(c => { totalCompras += (Number(c.total) || 0) })
    const baseCompras = totalCompras / 1.12
    const creditoFiscalIVA = totalCompras - baseCompras

    const elCompTotal = document.getElementById('rep-compras-total')
    const elCompCount = document.getElementById('rep-compras-count')
    const elCompCredito = document.getElementById('rep-compras-credito')
    const elCompBase = document.getElementById('rep-compras-base')

    if (elCompTotal) elCompTotal.textContent = `${UI.dinero(totalCompras)}`
    if (elCompCount) elCompCount.textContent = `(${comprasFiltradas.length} compra${comprasFiltradas.length === 1 ? '' : 's'})`
    document.getElementById('stat-compras').textContent = UI.dinero(totalCompras)
    document.getElementById('stat-compras-sub').textContent = `${comprasFiltradas.length} compra${comprasFiltradas.length === 1 ? '' : 's'} a proveedores`
    if (elCompCredito) elCompCredito.textContent = `${UI.dinero(creditoFiscalIVA)}`
    if (elCompBase) elCompBase.textContent = `${UI.dinero(baseCompras)}`

    renderTablaCompras(comprasFiltradas)

    // --- VISTA 3: IMPUESTOS SAT GT (DÉBITO vs CRÉDITO FISCAL) ---
    const baseVentasAfectas = acumuladoVentasAfectas / 1.12
    const debitoFiscalIVA = acumuladoVentasAfectas - baseVentasAfectas
    const ivaNetoPagar = debitoFiscalIVA - creditoFiscalIVA

    const elDebito = document.getElementById('sat-debito-fiscal')
    const elCredito = document.getElementById('sat-credito-fiscal')
    const elIvaNeto = document.getElementById('sat-iva-neto')
    const elIvaEstado = document.getElementById('sat-iva-estado')
    const elExplicacion = document.getElementById('sat-explicacion-contador')

    if (elDebito) elDebito.textContent = `${UI.dinero(debitoFiscalIVA)}`
    if (elCredito) elCredito.textContent = `${UI.dinero(creditoFiscalIVA)}`

    if (elIvaNeto) {
        if (ivaNetoPagar >= 0) {
            elIvaNeto.textContent = `${UI.dinero(ivaNetoPagar)}`
            elIvaNeto.className = ""
            if (elIvaEstado) elIvaEstado.textContent = "IVA estimado por pagar"
            if (elExplicacion) {
                elExplicacion.innerHTML = `En el período seleccionado, el <strong>Débito Fiscal</strong> generado por ventas afectas (${UI.dinero(debitoFiscalIVA)}) supera al <strong>Crédito Fiscal</strong> de compras registradas (${UI.dinero(creditoFiscalIVA)}). El monto a declarar y pagar ante SAT se calcula en <strong>${UI.dinero(ivaNetoPagar)}</strong>.`
            }
        } else {
            const remanente = Math.abs(ivaNetoPagar)
            elIvaNeto.textContent = `${UI.dinero(remanente)} (a favor)`
            elIvaNeto.className = "!text-ok"
            if (elIvaEstado) elIvaEstado.textContent = "Crédito fiscal a favor"
            if (elExplicacion) {
                elExplicacion.innerHTML = `En el período seleccionado, el <strong>Crédito Fiscal</strong> por compras de insumos (${UI.dinero(creditoFiscalIVA)}) es mayor al Débito Fiscal de ventas (${UI.dinero(debitoFiscalIVA)}). Se acumula un <strong>remanente de Crédito Fiscal a favor de ${UI.dinero(remanente)}</strong> para compensación en el siguiente mes.`
            }
        }
    }

    renderGraficaVentas(ventasProcesadas, rangoSeleccionado)
    renderTablaVentasRecientes(ventasProcesadas)
}

// Ventas por hora, día o mes según el período. Usa los mismos totales de la tabla.
function renderGraficaVentas(ventas, rango) {
    const caja = document.getElementById('grafica-ventas')
    if (!caja) return
    const ahora = new Date()
    const grupos = []
    let clave
    let titulo

    if (rango === 'hoy') {
        titulo = 'Ventas por hora'
        clave = f => String(f.getHours())
        const horas = ventas.map(v => new Date(v.fecha_venta).getHours())
        const desde = Math.min(7, ...horas)
        const hasta = Math.max(18, ...horas)
        for (let h = desde; h <= hasta; h++) grupos.push({ clave: String(h), corto: `${h}h`, largo: `${h}:00 a ${h}:59`, total: 0, n: 0 })
    } else if (rango === 'todo') {
        titulo = 'Ventas por mes'
        clave = f => `${f.getFullYear()}-${f.getMonth()}`
        const primera = ventas.reduce((min, v) => Math.min(min, new Date(v.fecha_venta).getTime()), ahora.getTime())
        // Hasta 24 meses; lo anterior sigue contado en las cifras de arriba.
        const inicio = new Date(Math.max(primera, new Date(ahora.getFullYear(), ahora.getMonth() - 23, 1).getTime()))
        for (let f = new Date(inicio.getFullYear(), inicio.getMonth(), 1); f <= ahora; f.setMonth(f.getMonth() + 1)) {
            grupos.push({ clave: clave(f), corto: f.toLocaleDateString('es-GT', { month: 'short' }), largo: f.toLocaleDateString('es-GT', { month: 'long', year: 'numeric' }), total: 0, n: 0 })
        }
    } else {
        titulo = 'Ventas por día'
        clave = f => f.toDateString()
        const inicio = rango === 'semana'
            ? new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() - 7)
            : new Date(ahora.getFullYear(), ahora.getMonth(), 1)
        for (let f = inicio; f <= ahora; f.setDate(f.getDate() + 1)) {
            grupos.push({ clave: clave(f), corto: rango === 'semana' ? f.toLocaleDateString('es-GT', { weekday: 'short', day: 'numeric' }) : String(f.getDate()), largo: f.toLocaleDateString('es-GT', { weekday: 'long', day: 'numeric', month: 'long' }), total: 0, n: 0 })
        }
    }

    const porClave = new Map(grupos.map(g => [g.clave, g]))
    ventas.forEach(v => {
        const g = porClave.get(clave(new Date(v.fecha_venta)))
        if (g) { g.total += v.metricas.totalVenta; g.n++ }
    })

    document.getElementById('titulo-grafica').textContent = titulo
    const nota = document.getElementById('grafica-nota')
    const maximo = Math.max(...grupos.map(g => g.total))
    if (!(maximo > 0)) {
        nota.textContent = ''
        caja.innerHTML = UI.vacio('Sin ventas en este período', 'Elige otro período arriba.', 'resumen')
        return
    }
    nota.textContent = `Mayor: ${UI.dinero(maximo)}, ${grupos.find(g => g.total === maximo).largo}`

    // Tope del eje redondeado a 1, 2, 2.5 o 5 por potencia de diez.
    const base = 10 ** Math.floor(Math.log10(maximo / 2))
    const paso = [1, 2, 2.5, 5, 10].map(m => m * base).find(p => p * 2 >= maximo)
    const tope = paso * 2
    const cada = Math.ceil(grupos.length / (caja.clientWidth < 480 ? 6 : 16))

    caja.innerHTML = `
        <div class="flex h-52 gap-3" aria-hidden="true">
            <div class="relative w-14 flex-none text-right text-xs text-ink-3">
                ${[2, 1, 0].map(i => `<span class="absolute right-0 -translate-y-1/2" style="top:${100 - i * 50}%">Q${(paso * i).toLocaleString('es-GT')}</span>`).join('')}
            </div>
            <div class="relative flex flex-1 items-end">
                ${[0, 50, 100].map(t => `<span class="absolute inset-x-0 border-t ${t === 100 ? 'border-line-strong' : 'border-line'}" style="top:${t}%"></span>`).join('')}
                ${grupos.map((g, i) => `<div class="group relative flex h-full flex-1 items-end justify-center px-px" data-barra="${i}"><span class="w-full max-w-7 rounded-t bg-brand transition-colors group-hover:bg-brand-hover" style="height:${g.total > 0 ? Math.max(1, g.total / tope * 100) : 0}%"></span></div>`).join('')}
                <div id="grafica-detalle" class="pointer-events-none absolute z-10 hidden whitespace-nowrap rounded border border-line-strong bg-surface px-2.5 py-1.5 text-sm shadow-pop"></div>
            </div>
        </div>
        <div class="mt-1.5 flex overflow-x-clip pl-[4.25rem] text-xs text-ink-3" aria-hidden="true">${grupos.map((g, i) => `<span class="flex min-w-0 flex-1 justify-center whitespace-nowrap">${i % cada === 0 ? g.corto : ''}</span>`).join('')}</div>
        <div class="sr-only"><table><caption>${titulo}</caption><thead><tr><th>Período</th><th>Ventas</th><th>Total</th></tr></thead><tbody>${grupos.filter(g => g.n).map(g => `<tr><td>${g.largo}</td><td>${g.n}</td><td>${UI.dinero(g.total)}</td></tr>`).join('')}</tbody></table></div>`

    const detalle = caja.querySelector('#grafica-detalle')
    caja.onpointerover = (e) => {
        const barra = e.target.closest('[data-barra]')
        detalle.classList.toggle('hidden', !barra)
        if (!barra) return
        const g = grupos[barra.dataset.barra]
        detalle.innerHTML = `<strong class="font-semibold">${UI.dinero(g.total)}</strong><br><span class="text-ink-2">${g.largo}, ${g.n} venta${g.n === 1 ? '' : 's'}</span>`
        const centro = barra.offsetLeft + barra.offsetWidth / 2
        detalle.style.left = `${Math.min(Math.max(0, centro - detalle.offsetWidth / 2), barra.parentElement.offsetWidth - detalle.offsetWidth)}px`
        detalle.style.top = '0'
    }
    caja.onpointerleave = () => detalle.classList.add('hidden')
}

function renderTablaCompras(compras) {
    const tbody = document.getElementById('tabla-reporte-compras')
    if (!tbody) return

    tbody.innerHTML = ''
    if (compras.length === 0) {
        tbody.innerHTML = UI.filaVacia(5, 'Sin compras en este período', 'Elige otro período arriba.', 'compra')
        return
    }

    let comprasHtml = ''
    compras.forEach(c => {
        const fechaFormat = new Date(c.created_at).toLocaleString('es-GT', { dateStyle: 'short', timeStyle: 'short' })
        const provNombre = c.proveedores?.nombre || 'Proveedor General'
        const totalNum = Number(c.total) || 0
        const creditoIva = totalNum - (totalNum / 1.12)

        comprasHtml += `
            <tr>
                <td class="whitespace-nowrap">${fechaFormat}</td>
                <td class="main">${UI.esc(provNombre)}</td>
                <td>${UI.esc(c.no_comprobante || 'S/N')}</td>
                <td class="num main">${UI.dinero(totalNum)}</td>
                <td class="num">${UI.dinero(creditoIva)}</td>
            </tr>
        `
    })
    tbody.innerHTML = comprasHtml
}

// 7. Renderizar Tabla de Ventas Recientes
function renderTablaVentasRecientes(ventasProcesadas) {
    const tbody = document.getElementById('tabla-ventas-recientes')
    if (!tbody) return

    tbody.innerHTML = ''

    if (ventasProcesadas.length === 0) {
        tbody.innerHTML = UI.filaVacia(6, 'Sin ventas en este período', 'Elige otro período arriba.', 'factura')
        return
    }

    const ultimasVentas = ventasProcesadas.slice(0, 15)
    let tbodyHtml = ''

    ultimasVentas.forEach(v => {
        const shortId = v.id.substring(0, 8)
        const fechaFormat = new Date(v.fecha_venta).toLocaleString('es-GT', { dateStyle: 'short', timeStyle: 'short' })
        const esPendiente = v.estado_factura === 'pendiente'

        tbodyHtml += `
            <tr>
                <td class="text-ink-2">${shortId}</td>
                <td class="whitespace-nowrap">${fechaFormat}</td>
                <td class="num">${v.metricas.cantidadItemsTotal}</td>
                <td class="num main">${UI.dinero(v.metricas.totalVenta)}</td>
                <td class="num">${UI.dinero(v.metricas.gananciaNetaVenta)}</td>
                <td>${esPendiente ? '<span class="badge badge-warn">Pendiente</span>' : '<span class="badge badge-ok">Facturada</span>'}</td>
            </tr>
        `
    })
    tbody.innerHTML = tbodyHtml
}

// 8. Alerta de existencia baja: cada producto según su propio aviso o, si no
// tiene, el general.
async function cargarAlertaStockBajo() {
    try {
        const { AVISO_GENERAL, UBICACION_BODEGA } = window.ProductoComun
        const [{ data: bajoGeneral, error }, { data: conAviso, error: errorAvisos }] = await Promise.all([
            supabase.from('productos').select('*').lte('stock_base', AVISO_GENERAL),
            supabase.from('stock_minimo_ubicacion').select('producto_id, stock_minimo, productos (*)').eq('ubicacion_id', UBICACION_BODEGA),
        ])

        if (error) throw error
        if (errorAvisos) console.warn('Sin avisos por producto, se usa el general:', errorAvisos)

        const propios = (conAviso || []).filter(m => m.productos)
        const idsPropios = new Set(propios.map(m => m.producto_id))
        const bajos = [
            ...(bajoGeneral || []).filter(p => !idsPropios.has(p.id)).map(p => ({ ...p, avisarEn: AVISO_GENERAL })),
            ...propios.map(m => ({ ...m.productos, avisarEn: Number(m.stock_minimo) || 0 })),
        ].filter(p => p.activo !== false && Number(p.stock_base) <= p.avisarEn)
        // Primero lo más urgente: lo que menos conserva de su propio aviso.
        const queda = p => Number(p.stock_base) <= 0 ? 0 : Number(p.stock_base) / p.avisarEn
        const count = bajos.length
        document.getElementById('stat-stock').textContent = `${count} producto${count === 1 ? '' : 's'}`
        document.getElementById('stat-stock-sub').textContent = count > 0
            ? 'Toca volver a comprar'
            : 'Ningún producto llegó a su aviso'

        document.getElementById('lista-stock-bajo').innerHTML = bajos
            .sort((a, b) => queda(a) - queda(b) || a.nombre.localeCompare(b.nombre, 'es'))
            .slice(0, 5)
            .map(p => `
                <li class="flex items-baseline justify-between gap-3 py-1">
                    <span class="truncate">${UI.esc(p.nombre)}</span>
                    ${Number(p.stock_base) <= 0
                        ? '<span class="badge badge-danger">Agotado</span>'
                        : `<span class="whitespace-nowrap font-medium">${UI.cantidad(p.stock_base)} <span class="font-normal text-ink-3">de ${UI.cantidad(p.avisarEn)} ${UI.esc(p.unidad_base || '')}</span></span>`}
                </li>`).join('')

    } catch (err) {
        console.error("Error al cargar alerta de stock bajo:", err)
        document.getElementById('stat-stock').textContent = '—'
        document.getElementById('stat-stock-sub').textContent = 'No se pudo consultar'
    }
}

// 8a. Saldo pendiente de los clientes. Solo lectura.
async function cargarCuentasPorCobrar() {
    const total = document.getElementById('stat-por-cobrar')
    const nota = document.getElementById('stat-por-cobrar-sub')
    try {
        const { data, error } = await window.Conexion.leerTodo(() => supabase.from('clientes').select('id, saldo_actual').gt('saldo_actual', 0).order('id'))
        if (error) throw error
        const deudores = data || []
        total.textContent = UI.dinero(deudores.reduce((suma, c) => suma + (Number(c.saldo_actual) || 0), 0))
        nota.textContent = deudores.length === 0 ? 'Ningún cliente con saldo' : `${deudores.length} cliente${deudores.length === 1 ? '' : 's'} con saldo, a hoy`
    } catch (err) {
        console.error('Error al cargar cuentas por cobrar:', err)
        total.textContent = '—'
        nota.textContent = 'No se pudo consultar'
    }
}

// 8b. Conciliación de Ventas Offline No Sincronizadas
// Ventas cobradas sin conexión que el servidor rechazó al sincronizar
// (stock insuficiente, crédito excedido, etc.). Antes quedaban atascadas
// solo en el localStorage del dispositivo del cajero, invisibles para
// cualquier otro admin — ver 27_conciliacion_ventas_offline.sql.
async function cargarVentasOfflineFallidas() {
    const panel = document.getElementById('panel-ventas-offline')
    const tbody = document.getElementById('tabla-ventas-offline')
    const badgeCount = document.getElementById('badge-offline-count')
    if (!panel || !tbody) return

    try {
        const { data: pendientes, error } = await supabase
            .from('ventas_offline_fallidas')
            .select('*')
            .eq('resuelto', false)
            .order('created_at', { ascending: false })

        if (error) throw error

        const lista = pendientes || []

        if (lista.length === 0) {
            panel.classList.add('hidden')
            return
        }

        panel.classList.remove('hidden')
        if (badgeCount) badgeCount.textContent = `${lista.length} pendiente${lista.length === 1 ? '' : 's'}`

        let filas = ''
        lista.forEach(v => {
            const fecha = new Date(v.created_at).toLocaleString('es-GT', { dateStyle: 'medium', timeStyle: 'short' })
            const totalFmt = Number(v.total).toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            const cantidadItems = Array.isArray(v.items) ? v.items.length : 0

            filas += `
                <tr>
                    <td class="whitespace-nowrap">${fecha}</td>
                    <td class="num main">Q${totalFmt}</td>
                    <td class="min-w-60">${UI.esc(v.error_mensaje)}</td>
                    <td class="num">${cantidadItems}</td>
                    <td class="acts">
                        <button type="button" class="btn-resolver-offline btn btn-secondary btn-sm" data-id="${v.id}">Marcar resuelta</button>
                    </td>
                </tr>
            `
        })
        tbody.innerHTML = filas

        tbody.querySelectorAll('.btn-resolver-offline').forEach(btn => {
            btn.addEventListener('click', async () => {
                const id = btn.getAttribute('data-id')
                if (!await UI.confirmar({ titulo: '¿Marcar esta venta como resuelta?', detalle: 'Confirma que ya la rehiciste, descartaste o ajustaste. Dejará de aparecer en esta lista.', aceptar: 'Marcar resuelta' })) return

                btn.disabled = true
                btn.textContent = 'Guardando...'

                try {
                    const { data: { session } } = await supabase.auth.getSession()
                    const { error: errorUpdate } = await supabase
                        .from('ventas_offline_fallidas')
                        .update({
                            resuelto: true,
                            resuelto_por: session?.user?.id || null,
                            resuelto_en: new Date().toISOString()
                        })
                        .eq('id', id)

                    if (errorUpdate) throw errorUpdate

                    await cargarVentasOfflineFallidas()
                } catch (err) {
                    console.error("Error al marcar venta offline como resuelta:", err)
                    alert("No se pudo marcar como resuelta: " + (err.message || err))
                    btn.disabled = false
                    btn.textContent = 'Marcar resuelta'
                }
            })
        })

    } catch (err) {
        console.error("Error al cargar ventas offline fallidas:", err)
    }
}

async function cargarAjustesOfflineFallidos() {
    const panel = document.getElementById('panel-ajustes-offline')
    const tbody = document.getElementById('tabla-ajustes-offline')
    const badgeCount = document.getElementById('badge-ajustes-offline-count')
    if (!panel || !tbody) return

    try {
        const { data: pendientes, error } = await supabase
            .from('movimientos_offline_fallidos')
            .select('*')
            .eq('resuelto', false)
            .order('created_at', { ascending: false })

        if (error) throw error

        const lista = pendientes || []

        if (lista.length === 0) {
            panel.classList.add('hidden')
            return
        }

        panel.classList.remove('hidden')
        if (badgeCount) badgeCount.textContent = `${lista.length} pendiente${lista.length === 1 ? '' : 's'}`

        let filas = ''
        lista.forEach(m => {
            const fecha = new Date(m.created_at).toLocaleString('es-GT', { dateStyle: 'medium', timeStyle: 'short' })
            const cantidadFmt = Number(m.cantidad).toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

            filas += `
                <tr>
                    <td class="whitespace-nowrap">${fecha}</td>
                    <td>${UI.esc(m.tipo_movimiento)}</td>
                    <td class="num">${cantidadFmt}</td>
                    <td class="min-w-60">${UI.esc(m.error_mensaje)}</td>
                    <td class="acts">
                        <button type="button" class="btn-resolver-ajuste-offline btn btn-secondary btn-sm" data-id="${m.id}">Marcar resuelto</button>
                    </td>
                </tr>
            `
        })
        tbody.innerHTML = filas

        tbody.querySelectorAll('.btn-resolver-ajuste-offline').forEach(btn => {
            btn.addEventListener('click', async () => {
                const id = btn.getAttribute('data-id')
                if (!await UI.confirmar({ titulo: '¿Marcar este ajuste como resuelto?', detalle: 'Confirma que ya lo rehiciste, descartaste o corregiste. Dejará de aparecer en esta lista.', aceptar: 'Marcar resuelto' })) return

                btn.disabled = true
                btn.textContent = 'Guardando...'

                try {
                    const { data: { session } } = await supabase.auth.getSession()
                    const { error: errorUpdate } = await supabase
                        .from('movimientos_offline_fallidos')
                        .update({
                            resuelto: true,
                            resuelto_por: session?.user?.id || null,
                            resuelto_en: new Date().toISOString()
                        })
                        .eq('id', id)

                    if (errorUpdate) throw errorUpdate

                    await cargarAjustesOfflineFallidos()
                } catch (err) {
                    console.error("Error al marcar ajuste offline como resuelto:", err)
                    alert("No se pudo marcar como resuelto: " + (err.message || err))
                    btn.disabled = false
                    btn.textContent = 'Marcar resuelto'
                }
            })
        })

    } catch (err) {
        console.error("Error al cargar ajustes offline fallidos:", err)
    }
}

// 9. Manejo de Sub-Vistas Financieras
function cambiarVistaFinanciera(vista) {
    ['ganancias', 'compras', 'impuestos'].forEach(nombre => {
        const activa = nombre === vista
        const boton = document.getElementById(`btn-vista-${nombre}`)
        boton?.classList.toggle('is-active', activa)
        boton?.setAttribute('aria-selected', activa)
        document.getElementById(`vista-container-${nombre}`)?.classList.toggle('hidden', !activa)
    })
}

document.getElementById('btn-vista-ganancias')?.addEventListener('click', () => cambiarVistaFinanciera('ganancias'));
document.getElementById('btn-vista-compras')?.addEventListener('click', () => cambiarVistaFinanciera('compras'));
document.getElementById('btn-vista-impuestos')?.addEventListener('click', () => cambiarVistaFinanciera('impuestos'));

// El control de período escribe en el select oculto, que es el que leen los cálculos.
document.querySelectorAll('.segment-tab').forEach(tab => {
    tab.addEventListener('click', () => {
        document.querySelectorAll('.segment-tab').forEach(t => {
            t.classList.toggle('is-active', t === tab)
            t.setAttribute('aria-pressed', t === tab)
        })
        const select = document.getElementById('select-rango')
        select.value = tab.dataset.range
        select.dispatchEvent(new Event('change'))
    })
})

// Globalizar funciones
window.procesarYRenderizarDashboard = procesarYRenderizarDashboard

// Listeners globales
document.getElementById('select-rango')?.addEventListener('change', () => {
    procesarYRenderizarDashboard()
})

document.getElementById('btn-logout')?.addEventListener('click', async () => {
    await window.AuthGuard.cerrarSesion(supabase)
    window.location.href = 'index.html'
})

// Si esta pantalla queda abierta cuando la laptop recupera conexión (p.ej.
// al conectarla en casa), refrescar los paneles de conciliación offline.
window.addEventListener('sync-queue:completado', () => {
    cargarVentasOfflineFallidas()
    cargarAjustesOfflineFallidos()
})

// Inicializar la validación al cargar la página
validarAccesoAdmin()