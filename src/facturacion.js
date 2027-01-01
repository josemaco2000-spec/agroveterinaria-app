const { createClient } = window.supabase

const supabaseUrl = 'https://tioqayfuqigkrakxlecx.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRpb3FheWZ1cWlna3Jha3hsZWN4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxNTE5NDksImV4cCI6MjEwMTcyNzk0OX0.HD_36_xe7Ms7_K0hefJ_H3vKx1SPnmvMeML55kcINUI'
const supabase = createClient(supabaseUrl, supabaseKey)

// Estado Global
let ventas = []
let estadoFiltroTab = 'pendiente' // 'pendiente' o 'facturada_manual'

// 1. Guard de Autenticación (Solo Admin)
async function validarAccesoAdmin() {
    const datos = await window.AuthGuard.requireSession(supabase, {
        rolPermitido: 'admin',
        redirectRolInvalido: 'pos.html',
    })
    if (!datos) return

    const nombreUsuario = datos.nombre_completo || datos.email
    const adminEmail = document.getElementById('admin-email') || document.getElementById('user-email') || document.getElementById('usuario-info')
    if (adminEmail) {
        adminEmail.textContent = nombreUsuario
    }

    cargarVentas()
}

// 2. Cargar Registro General de Ventas
async function cargarVentas() {
    const tbody = document.getElementById('tabla-ventas')
    tbody.innerHTML = '<tr><td colspan="6" class="p-6 text-center text-gray-500">Cargando registro de ventas...</td></tr>'

    try {
        const { data, error } = await supabase
            .from('ventas')
            .select('*')
            .order('fecha_venta', { ascending: false })

        if (error) throw error

        ventas = data || []
        actualizarMetricas()
        renderTabla()

    } catch (err) {
        console.error("Error al cargar ventas:", err)
        tbody.innerHTML = `<tr><td colspan="6" class="p-6 text-center text-red-500 font-semibold">Error al cargar ventas: ${err.message}</td></tr>`
    }
}

// 3. Actualizar Tarjetas de Resumen
function actualizarMetricas() {
    const vigentes = ventas.filter(v => !v.anulada_en)
    const pendientes = vigentes.filter(v => v.estado_factura === 'pendiente')
    const facturadas = vigentes.filter(v => v.estado_factura === 'facturada_manual')

    const totalPendienteMonto = pendientes.reduce((sum, v) => sum + Number(v.total || 0), 0)
    const totalFacturadasMonto = facturadas.reduce((sum, v) => sum + Number(v.total || 0), 0)

    document.getElementById('stat-pendientes-monto').textContent = `Q${totalPendienteMonto.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    document.getElementById('stat-pendientes-count').textContent = `${pendientes.length} ventas pendientes de facturar`

    document.getElementById('stat-facturadas-monto').textContent = `Q${totalFacturadasMonto.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    document.getElementById('stat-facturadas-count').textContent = `${facturadas.length} ventas facturadas manualmente`
}

// 4. Renderizar Tabla según Pestaña y Búsqueda
function renderTabla() {
    const tbody = document.getElementById('tabla-ventas')
    const query = document.getElementById('input-busqueda')?.value.toLowerCase().trim() || ''

    // Filtrar por estado de la pestaña activa
    let listaFiltrada = ventas.filter(v => v.estado_factura === estadoFiltroTab)

    // Filtrar por término de búsqueda si existe
    if (query) {
        listaFiltrada = listaFiltrada.filter(v => {
            const shortId = v.id.substring(0, 8).toLowerCase()
            const fullId = v.id.toLowerCase()
            const numFactura = (v.numero_factura_fisica || '').toLowerCase()
            const fechaStr = new Date(v.fecha_venta).toLocaleString('es-GT').toLowerCase()

            return shortId.includes(query) || fullId.includes(query) || numFactura.includes(query) || fechaStr.includes(query)
        })
    }

    tbody.innerHTML = ''

    if (listaFiltrada.length === 0) {
        const msg = estadoFiltroTab === 'pendiente' 
            ? 'No hay ventas pendientes por facturar.' 
            : 'No hay ventas facturadas registradas.'
        tbody.innerHTML = `
            <tr>
                <td colspan="6" class="p-0">
                    <div class="py-12 px-6 rounded-3xl bg-forest-950/40 border border-dashed border-emerald-500/20 text-center flex flex-col items-center justify-center my-2">
                        <svg class="w-16 h-16 text-slate-400 dark:text-slate-500 mb-3 stroke-[1.2]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"></path>
                        </svg>
                        <p class="text-xs text-slate-400 dark:text-slate-500 font-medium">${msg}</p>
                    </div>
                </td>
            </tr>`
        return
    }

    let tbodyHtml = ''
    listaFiltrada.forEach(venta => {
        const shortId = venta.id.substring(0, 8)
        const fechaFormat = new Date(venta.fecha_venta).toLocaleString('es-GT', {
            dateStyle: 'medium',
            timeStyle: 'short'
        })

        const totalNum = Number(venta.total) || 0
        const totalFormateado = totalNum.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

        const esPendiente = venta.estado_factura === 'pendiente'
        const badgeEstado = venta.anulada_en
            ? '<span class="inline-block bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20 text-xs px-2.5 py-1 rounded-full font-bold">✕ Anulada</span>'
            : esPendiente
            ? '<span class="inline-block bg-amber-500/10 text-amber-600 dark:text-amber-300 border border-amber-500/20 text-xs px-2.5 py-1 rounded-full font-bold">⏳ Pendiente</span>'
            : '<span class="inline-block bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 border border-emerald-500/20 text-xs px-2.5 py-1 rounded-full font-bold">✓ Facturada</span>'

        const numFacturaDisplay = venta.numero_factura_fisica
            ? `<span class="font-mono font-bold text-slate-800 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700">📄 ${venta.numero_factura_fisica}</span>`
            : '<span class="text-xs text-slate-400 dark:text-slate-500 italic">Sin registrar</span>'

        const botonFacturar = esPendiente && !venta.anulada_en
            ? `<button class="btn-abrir-facturar bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 text-white text-xs font-bold px-3 py-1.5 rounded-xl shadow transition inline-flex items-center gap-1" data-id="${venta.id}" data-total="${totalFormateado}">
                📝 Registrar Factura
               </button>`
            : ''
        const botonEditar = venta.anulada_en ? '' : `
            <button class="btn-editar-venta bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border border-amber-500/40 text-xs font-bold px-3 py-1.5 rounded-xl transition" data-id="${venta.id}">
                ✏️ Editar
            </button>`

        tbodyHtml += `
            <tr class="glass-panel glass-panel-hover rounded-2xl transition-all duration-200 shadow-sm text-slate-800 dark:text-slate-200 group">
                <td class="p-3.5 pl-6 font-mono text-xs font-bold text-emerald-600 dark:text-emerald-400">#${shortId}</td>
                <td class="p-3.5 text-xs font-medium text-slate-700 dark:text-slate-300">${fechaFormat}</td>
                <td class="p-3.5 font-extrabold text-amber-600 dark:text-amber-400">Q${totalFormateado}</td>
                <td class="p-3.5">${badgeEstado}</td>
                <td class="p-3.5">${numFacturaDisplay}</td>
                <td class="p-3.5 text-center">
                    <div class="flex items-center justify-center gap-2">
                        <button class="btn-ver-detalle bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 dark:text-blue-300 border border-blue-500/20 text-xs font-bold px-3 py-1.5 rounded-xl transition inline-flex items-center gap-1" data-id="${venta.id}">
                            👁️ Detalle
                        </button>
                        ${botonFacturar}
                        ${botonEditar}
                    </div>
                </td>
            </tr>
        `
    })

    tbody.innerHTML = tbodyHtml

    // Event listeners para los botones de las filas
    tbody.querySelectorAll('.btn-ver-detalle').forEach(btn => {
        btn.addEventListener('click', () => {
            const ventaId = btn.getAttribute('data-id')
            abrirModalDetalle(ventaId)
        })
    })

    tbody.querySelectorAll('.btn-abrir-facturar').forEach(btn => {
        btn.addEventListener('click', () => {
            const ventaId = btn.getAttribute('data-id')
            const total = btn.getAttribute('data-total')
            abrirModalFacturar(ventaId, total)
        })
    })

    tbody.querySelectorAll('.btn-editar-venta').forEach(btn => {
        btn.addEventListener('click', () => editarVenta(ventas.find(v => v.id === btn.getAttribute('data-id'))))
    })
}

// 5. Control de Pestañas (Tabs)
const tabPendientes = document.getElementById('tab-pendientes')
const tabFacturadas = document.getElementById('tab-facturadas')

tabPendientes?.addEventListener('click', () => {
    estadoFiltroTab = 'pendiente'
    tabPendientes.className = 'px-5 py-2 rounded-lg text-sm font-bold transition bg-white text-gray-800 shadow-sm'
    tabFacturadas.className = 'px-5 py-2 rounded-lg text-sm font-semibold transition text-gray-500 hover:text-gray-800'
    renderTabla()
})

tabFacturadas?.addEventListener('click', () => {
    estadoFiltroTab = 'facturada_manual'
    tabFacturadas.className = 'px-5 py-2 rounded-lg text-sm font-bold transition bg-white text-gray-800 shadow-sm'
    tabPendientes.className = 'px-5 py-2 rounded-lg text-sm font-semibold transition text-gray-500 hover:text-gray-800'
    renderTabla()
})

// Buscador en vivo
document.getElementById('input-busqueda')?.addEventListener('input', renderTabla)

// 6. Modal Registrar Factura
const modalFacturar = document.getElementById('modal-facturar')
const btnCerrarFacturar = document.getElementById('btn-cerrar-modal-facturar')
const btnCerrarFacturarX = document.getElementById('btn-cerrar-modal-facturar-x')

function abrirModalFacturar(ventaId, totalFormatted) {
    document.getElementById('factura-venta-id').value = ventaId
    document.getElementById('factura-venta-shortid').textContent = '#' + ventaId.substring(0, 8)
    document.getElementById('factura-venta-monto').textContent = `Q${totalFormatted}`
    
    const inputNum = document.getElementById('factura-numero')
    inputNum.value = ''

    modalFacturar.classList.remove('hidden')
    inputNum.focus()
}

function cerrarModalFacturar() {
    modalFacturar.classList.add('hidden')
    document.getElementById('form-factura').reset()
}

btnCerrarFacturar?.addEventListener('click', cerrarModalFacturar)
btnCerrarFacturarX?.addEventListener('click', cerrarModalFacturar)

modalFacturar?.addEventListener('click', (e) => {
    if (e.target === modalFacturar) cerrarModalFacturar()
})

// Form submit registrar factura
document.getElementById('form-factura')?.addEventListener('submit', async (e) => {
    e.preventDefault()

    const ventaId = document.getElementById('factura-venta-id').value
    const numFactura = document.getElementById('factura-numero').value.trim()

    if (!ventaId || !numFactura) return

    const btnGuardar = document.getElementById('btn-guardar-factura')
    const textoOrig = btnGuardar.textContent
    btnGuardar.textContent = 'Guardando...'
    btnGuardar.disabled = true

    try {
        const { error } = await supabase
            .from('ventas')
            .update({
                estado_factura: 'facturada_manual',
                numero_factura_fisica: numFactura
            })
            .eq('id', ventaId)

        if (error) throw error

        alert(`¡Factura física "${numFactura}" registrada con éxito!`)
        cerrarModalFacturar()
        await cargarVentas()

    } catch (err) {
        console.error("Error registrando factura:", err)
        alert("Error al guardar la factura: " + (err.message || err))
    } finally {
        btnGuardar.textContent = textoOrig
        btnGuardar.disabled = false
    }
})

// 7. Modal Ver Detalle de Venta
const modalDetalle = document.getElementById('modal-detalle')
const btnCerrarDetalle = document.getElementById('btn-cerrar-modal-detalle')
const btnCerrarDetalleX = document.getElementById('btn-cerrar-modal-detalle-x')

async function abrirModalDetalle(ventaId) {
    const venta = ventas.find(v => v.id === ventaId)
    if (!venta) return

    const shortId = venta.id.substring(0, 8)
    const fechaStr = new Date(venta.fecha_venta).toLocaleString('es-GT', { dateStyle: 'medium', timeStyle: 'short' })
    const totalNum = Number(venta.total) || 0

    document.getElementById('detalle-venta-id').textContent = `ID: ${venta.id}`
    document.getElementById('detalle-fecha').textContent = fechaStr
    document.getElementById('detalle-estado').textContent = venta.anulada_en ? '✕ Anulada' : venta.estado_factura === 'pendiente' ? '⏳ Pendiente' : '✓ Facturada'
    document.getElementById('detalle-factura-num').textContent = venta.numero_factura_fisica || 'Sin registrar'
    document.getElementById('detalle-total').textContent = `Q${totalNum.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

    modalDetalle.classList.remove('hidden')
    await cargarDetalleItems(ventaId)
}

function cerrarModalDetalle() {
    modalDetalle.classList.add('hidden')
}

btnCerrarDetalle?.addEventListener('click', cerrarModalDetalle)
btnCerrarDetalleX?.addEventListener('click', cerrarModalDetalle)

modalDetalle?.addEventListener('click', (e) => {
    if (e.target === modalDetalle) cerrarModalDetalle()
})

async function cargarDetalleItems(ventaId) {
    const tbody = document.getElementById('tabla-detalle-items')
    tbody.innerHTML = '<tr><td colspan="3" class="p-4 text-center text-gray-500">Cargando productos del ticket...</td></tr>'

    try {
        const { data: detalles, error } = await supabase
            .from('detalle_ventas')
            .select(`
                *,
                presentaciones (
                    nombre_presentacion,
                    productos (
                        nombre
                    )
                )
            `)
            .eq('venta_id', ventaId)

        if (error) throw error

        tbody.innerHTML = ''

        if (!detalles || detalles.length === 0) {
            tbody.innerHTML = '<tr><td colspan="3" class="p-4 text-center text-gray-400 italic">No hay ítems registrados en esta venta.</td></tr>'
            return
        }

        let detallesHtml = ''
        detalles.forEach(item => {
            const pres = item.presentaciones
            const prodNombre = pres?.productos?.nombre || 'Producto'
            const presNombre = pres?.nombre_presentacion || 'Presentación'
            const subtotalNum = Number(item.subtotal) || 0
            const subtotalFormateado = subtotalNum.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

            detallesHtml += `
                <tr class="border-b border-gray-100 hover:bg-gray-50">
                    <td class="p-3">
                        <div class="font-bold text-gray-800 text-xs">${prodNombre}</div>
                        <div class="text-xs text-green-700 font-semibold">${presNombre}</div>
                    </td>
                    <td class="p-3 text-center font-bold text-gray-700">${item.cantidad}</td>
                    <td class="p-3 text-right font-extrabold text-gray-900">Q${subtotalFormateado}</td>
                </tr>
            `
        })
        tbody.innerHTML = detallesHtml

    } catch (err) {
        console.error("Error al cargar detalle del ticket:", err)
        tbody.innerHTML = `<tr><td colspan="3" class="p-4 text-center text-red-500">Error: ${err.message}</td></tr>`
    }
}

// 8. Editar o anular una venta (con PIN y motivo, ver edicion.js)
async function editarVenta(venta) {
    const { abrir, campo, numero, rejilla, casilla, nodo } = window.Edicion
    const [detalle, resClientes] = await Promise.all([
        supabase.from('detalle_ventas').select('*, presentaciones (nombre_presentacion, productos (nombre))').eq('venta_id', venta.id),
        supabase.from('clientes').select('*').order('nombre', { ascending: true })
    ])
    const error = detalle.error || resClientes.error
    if (error) {
        alert('No se pudo cargar la venta: ' + error.message)
        return
    }
    const clientes = resClientes.data || []

    const cliente = campo({
        etiqueta: 'Cliente', valor: venta.cliente_id || '',
        opciones: [['', 'Consumidor Final (CF)'], ...clientes.map(c => [c.id, `${c.nombre} (NIT: ${c.nit || 'CF'})`])]
    })
    const pago = campo({ etiqueta: 'Tipo de pago', valor: venta.tipo_pago || 'EFECTIVO', opciones: [['EFECTIVO', 'Efectivo'], ['TRANSFERENCIA', 'Transferencia'], ['CREDITO', 'Crédito']] })
    const factura = venta.estado_factura === 'facturada_manual'
        ? campo({ etiqueta: 'No. factura física', valor: venta.numero_factura_fisica, maxlength: 60 }) : null
    const anular = casilla('Anular toda la venta: el producto regresa al inventario y queda en Q0.00')

    const lineas = (detalle.data || []).filter(d => Number(d.cantidad) > 0).map(d => ({
        d,
        nombre: `${d.presentaciones?.productos?.nombre || 'Producto'} — ${d.presentaciones?.nombre_presentacion || ''}`,
        cantidad: campo({ etiqueta: 'Cantidad', tipo: 'number', valor: Number(d.cantidad), min: 0, step: 'any' }),
        precio: campo({ etiqueta: 'Precio cobrado c/u (Q)', tipo: 'number', valor: (Number(d.subtotal) / Number(d.cantidad)).toFixed(2), min: 0, step: '0.01' })
    }))
    // Igual que el servidor: si el precio no se tocó se usa el exacto (un
    // descuento puede dejar fracciones de centavo por unidad).
    const subtotal = l => {
        const precio = l.precio.cambio() ? numero(l.precio.input) : Number(l.d.subtotal) / Number(l.d.cantidad)
        return Math.round((numero(l.cantidad.input) || 0) * (precio || 0) * 100) / 100
    }

    const cuerpo = nodo('div', 'space-y-4')
    cuerpo.append(rejilla(...[cliente, pago, factura].filter(Boolean).map(c => c.el)))
    lineas.forEach(l => {
        const caja = nodo('fieldset', 'rounded-2xl border border-slate-200 dark:border-slate-700 p-4')
        const campos = nodo('div', 'grid grid-cols-2 sm:grid-cols-3 gap-3 items-end')
        l.subtotalEl = nodo('p', 'col-span-2 sm:col-span-1 text-right text-sm font-bold pb-2')
        campos.append(l.cantidad.el, l.precio.el, l.subtotalEl)
        caja.append(nodo('legend', 'px-2 text-sm font-bold', l.nombre), campos)
        cuerpo.append(caja)
    })
    const total = nodo('p', 'text-right text-sm font-bold')
    total.id = 'edicion-total'
    cuerpo.append(nodo('p', 'text-xs text-slate-500 dark:text-slate-400', 'Para quitar un producto de la venta, pon su cantidad en 0.'), total, anular.el)

    const pintarTotal = () => {
        lineas.forEach(l => { l.subtotalEl.textContent = `Q${(anular.input.checked ? 0 : subtotal(l)).toFixed(2)}` })
        const suma = anular.input.checked ? 0 : lineas.reduce((t, l) => t + subtotal(l), 0)
        total.textContent = `Total: Q${Number(venta.total).toFixed(2)} → Q${suma.toFixed(2)}`
        cuerpo.querySelectorAll('input:not(#edicion-anular), select').forEach(i => { i.disabled = anular.input.checked })
    }
    cuerpo.addEventListener('input', pintarTotal)
    pintarTotal()

    abrir({
        titulo: '✏️ Editar venta',
        resumen: `Venta #${venta.id.substring(0, 8)} del ${new Date(venta.fecha_venta).toLocaleString('es-GT', { dateStyle: 'medium', timeStyle: 'short' })}`
            + (factura ? '. Ya tiene factura física: si cambia el total, corrígela también en la SAT.' : ''),
        cuerpo,
        faltantes: () => {
            if (anular.input.checked) return []
            const falta = []
            if (pago.input.value === 'CREDITO' && !cliente.input.value) falta.push({ texto: 'Elegir el cliente (una venta a crédito no puede ser CF)', campo: cliente.input })
            if (factura && !factura.input.value.trim()) falta.push({ texto: 'Escribir el número de factura', campo: factura.input })
            lineas.forEach(l => {
                if (numero(l.cantidad.input) === null) falta.push({ texto: `Escribir la cantidad de ${l.nombre}`, campo: l.cantidad.input })
                if (numero(l.precio.input) === null) falta.push({ texto: `Escribir el precio de ${l.nombre}`, campo: l.precio.input })
            })
            if (falta.length === 0 && ![cliente, pago, factura, ...lineas.flatMap(l => [l.cantidad, l.precio])].some(c => c?.cambio())) {
                falta.push({ texto: 'Cambiar al menos un dato de la venta', campo: cliente.input })
            }
            return falta
        },
        guardar: ({ pin, motivo }) => {
            const cambios = {}
            if (anular.input.checked) {
                cambios.anular = true
            } else {
                if (cliente.cambio()) cambios.cliente_id = cliente.input.value
                if (pago.cambio()) cambios.tipo_pago = pago.input.value
                if (factura?.cambio()) cambios.numero_factura = factura.input.value.trim()
                cambios.items = lineas.filter(l => l.cantidad.cambio() || l.precio.cambio()).map(l => ({
                    id: l.d.id,
                    ...(l.cantidad.cambio() && { cantidad: numero(l.cantidad.input) }),
                    ...(l.precio.cambio() && { precio: numero(l.precio.input) })
                }))
            }
            return supabase.rpc('editar_venta', { p_venta_id: venta.id, p_cambios: cambios, p_pin: pin, p_motivo: motivo })
        },
        alGuardar: cargarVentas
    })
}

// Tecla Escape para modales
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if (!modalFacturar.classList.contains('hidden')) cerrarModalFacturar()
        if (!modalDetalle.classList.contains('hidden')) cerrarModalDetalle()
    }
})

// Logout
document.getElementById('btn-logout')?.addEventListener('click', async () => {
    await window.AuthGuard.cerrarSesion(supabase)
    window.location.href = 'index.html'
})

// Inicializar
validarAccesoAdmin()
