const { createClient } = window.supabase

const supabaseUrl = 'https://tioqayfuqigkrakxlecx.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRpb3FheWZ1cWlna3Jha3hsZWN4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxNTE5NDksImV4cCI6MjEwMTcyNzk0OX0.HD_36_xe7Ms7_K0hefJ_H3vKx1SPnmvMeML55kcINUI'
const supabase = createClient(supabaseUrl, supabaseKey)

// Estado Global
let listProveedores = []
let listProductos = []
let itemsCargadosCompra = []

// 1. Guard de Autenticación (Solo Admin)
async function validarAcceso() {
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

    await Promise.all([
        cargarProveedores(),
        cargarProductos(),
        cargarCompras()
    ])
}

// 2. Cargar Proveedores
async function cargarProveedores() {
    const tbody = document.getElementById('tabla-proveedores')
    const selectProv = document.getElementById('compra-proveedor-id')
    tbody.innerHTML = '<tr><td colspan="5" class="p-4 text-center text-gray-500">Cargando proveedores...</td></tr>'

    try {
        const { data: proveedores, error } = await supabase
            .from('proveedores')
            .select('*')
            .order('nombre', { ascending: true })

        if (error) throw error

        listProveedores = proveedores || []
        tbody.innerHTML = ''

        if (selectProv) {
            selectProv.innerHTML = '<option value="">Selecciona el proveedor...</option>'
        }

        if (listProveedores.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" class="p-6 text-center text-gray-400 italic">No hay proveedores registrados aún.</td></tr>'
            return
        }

        let proveedoresHtml = ''
        listProveedores.forEach(p => {
            // Rellenar tabla
            proveedoresHtml += `
                <tr class="hover:bg-gray-50 border-b border-gray-100">
                    <td class="p-4 font-bold text-gray-800">${p.nombre}</td>
                    <td class="p-4 font-mono">${p.nit || 'CF'}</td>
                    <td class="p-4">${p.telefono || 'Sin teléfono'}</td>
                    <td class="p-4 font-semibold text-green-700">${p.contacto_nombre || '--'}</td>
                    <td class="p-4 text-xs text-gray-500">${p.direccion || 'No especificada'}</td>
                </tr>
            `

            // Rellenar Select Modal
            if (selectProv) {
                const opt = document.createElement('option')
                opt.value = p.id
                opt.textContent = p.nombre
                selectProv.appendChild(opt)
            }
        })
        tbody.innerHTML = proveedoresHtml

    } catch (err) {
        console.error("Error al cargar proveedores:", err)
        tbody.innerHTML = `<tr><td colspan="5" class="p-4 text-center text-red-500">Error: ${err.message}</td></tr>`
    }
}

// 3. Cargar Productos para el Formulario de Items
async function cargarProductos() {
    const selectProd = document.getElementById('item-producto-id')
    if (!selectProd) return

    try {
        const { data: productos, error } = await supabase
            .from('productos')
            .select('*')
            .order('nombre', { ascending: true })

        if (error) throw error

        listProductos = (productos || []).filter(p => p.activo !== false)
        renderOpcionesProductos()
    } catch (err) {
        console.error("Error cargando productos:", err)
    }
}

function renderOpcionesProductos() {
    const selectProd = document.getElementById('item-producto-id')
    selectProd.innerHTML = '<option value="">Selecciona el producto...</option>'
    listProductos.forEach(p => {
        const opt = document.createElement('option')
        opt.value = p.id
        opt.textContent = `${p.nombre} (${p.unidad_base})`
        selectProd.appendChild(opt)
    })
}

// 4. Cargar Historial de Compras
async function cargarCompras() {
    const tbody = document.getElementById('tabla-compras')
    tbody.innerHTML = '<tr><td colspan="5" class="p-4 text-center text-gray-500">Cargando historial de compras...</td></tr>'

    try {
        const { data: compras, error } = await supabase
            .from('compras')
            .select(`
                *,
                proveedores (
                    nombre
                )
            `)
            .order('created_at', { ascending: false })

        if (error) throw error

        tbody.innerHTML = ''

        if (!compras || compras.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="5" class="p-0">
                        <div class="py-12 px-6 rounded-3xl bg-forest-950/40 border border-dashed border-emerald-500/20 text-center flex flex-col items-center justify-center my-2">
                            <svg class="w-16 h-16 text-slate-400 dark:text-slate-500 mb-3 stroke-[1.2]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"></path>
                            </svg>
                            <p class="text-xs text-slate-400 dark:text-slate-500 font-medium">No se registran compras abastecidas en Agrovet Campo Alto.</p>
                        </div>
                    </td>
                </tr>`
            return
        }

        let comprasHtml = ''
        compras.forEach(c => {
            const fechaStr = new Date(c.created_at).toLocaleString('es-GT', { dateStyle: 'medium', timeStyle: 'short' })
            const totalFmt = (Number(c.total) || 0).toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

            comprasHtml += `
                <tr class="glass-panel glass-panel-hover rounded-2xl transition-all duration-200 shadow-sm text-slate-800 dark:text-slate-200 group">
                    <td class="p-3.5 pl-6 font-mono text-xs text-slate-600 dark:text-slate-300">${fechaStr}</td>
                    <td class="p-3.5 font-bold text-slate-900 dark:text-white">${c.proveedores?.nombre || 'Proveedor dado de baja'}</td>
                    <td class="p-3.5 font-mono text-slate-700 dark:text-slate-200 font-semibold">${c.no_comprobante || 'S/N'}</td>
                    <td class="p-3.5 text-right font-extrabold text-blue-600 dark:text-blue-400">Q${totalFmt}</td>
                    <td class="p-3.5 text-center">
                        <button class="btn-ver-detalle bg-slate-800/80 hover:bg-slate-700 text-slate-200 font-bold px-3 py-1.5 rounded-xl border border-slate-700 transition text-xs inline-flex items-center gap-1" data-id="${c.id}">
                            👁️ Ver Renglones
                        </button>
                        ${c.anulada_en
                            ? '<span class="inline-block ml-2 text-xs font-bold text-rose-700 dark:text-rose-300">Anulada</span>'
                            : `<button class="btn-editar-compra ml-2 bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border border-amber-500/40 font-bold px-3 py-1.5 rounded-xl transition text-xs" data-id="${c.id}">✏️ Editar</button>`}
                    </td>
                </tr>
            `
        })
        tbody.innerHTML = comprasHtml

        tbody.querySelectorAll('.btn-editar-compra').forEach(btn => {
            btn.addEventListener('click', () => editarCompra(compras.find(c => c.id === btn.getAttribute('data-id'))))
        })

        // Event listener delegado
        tbody.querySelectorAll('.btn-ver-detalle').forEach(btn => {
            btn.addEventListener('click', () => {
                abrirDetalleCompra(btn.getAttribute('data-id'))
            })
        })

    } catch (err) {
        console.error("Error al cargar historial:", err)
        tbody.innerHTML = `<tr><td colspan="5" class="p-4 text-center text-red-500">Error: ${err.message}</td></tr>`
    }
}

// 5. Detalles de una Compra Específica (Modal Ver Renglones)
async function abrirDetalleCompra(compraId) {
    const modal = document.getElementById('modal-detalle-compra')
    const generalEl = document.getElementById('detalle-compra-general')
    const tbody = document.getElementById('tabla-detalle-compra-rows')

    modal.classList.remove('hidden')
    generalEl.innerHTML = 'Cargando cabecera...'
    tbody.innerHTML = '<tr><td colspan="5" class="p-4 text-center">Cargando renglones...</td></tr>'

    try {
        // Cabecera
        const { data: compra, error: errC } = await supabase
            .from('compras')
            .select(`
                *,
                proveedores (
                    nombre,
                    nit
                )
            `)
            .eq('id', compraId)
            .single()

        if (errC) throw errC

        const fechaFmt = new Date(compra.created_at).toLocaleString('es-GT', { dateStyle: 'medium', timeStyle: 'short' })
        generalEl.innerHTML = `
            <div class="grid grid-cols-2 gap-2 text-xs">
                <div><strong>Proveedor:</strong> ${compra.proveedores?.nombre || 'N/A'} (NIT: ${compra.proveedores?.nit || 'CF'})</div>
                <div><strong>No. Factura/Comprobante:</strong> ${compra.no_comprobante || 'Sin número'}</div>
                <div><strong>Fecha Abastecimiento:</strong> ${fechaFmt}</div>
                <div><strong>Monto Total Compra:</strong> <span class="font-bold text-green-700">Q${Number(compra.total).toFixed(2)}</span></div>
            </div>
        `

        // Detalles (Resiliente a variaciones de claves foráneas en Supabase)
        let detalles = []

        // Intento 1: embed con FK hint explícita lotes!lote_id
        let { data: detData, error: errD } = await supabase
            .from('detalle_compras')
            .select(`
                *,
                productos (
                    nombre,
                    unidad_base
                ),
                lotes!lote_id (
                    numero_lote
                )
            `)
            .eq('compra_id', compraId)

        // Intento 2: embed simple
        if (errD) {
            const res2 = await supabase
                .from('detalle_compras')
                .select(`
                    *,
                    productos (
                        nombre,
                        unidad_base
                    ),
                    lotes (
                        numero_lote
                    )
                `)
                .eq('compra_id', compraId)
            detData = res2.data
            errD = res2.error
        }

        // Intento 3: Fallback si la relación de lotes no existe en el caché de PostgREST en Supabase
        if (errD) {
            console.warn("Embed de lotes falló en Supabase, realizando fallback manual:", errD.message || errD)
            const { data: fallbackData, error: errFallback } = await supabase
                .from('detalle_compras')
                .select(`
                    *,
                    productos (
                        nombre,
                        unidad_base
                    )
                `)
                .eq('compra_id', compraId)

            if (errFallback) throw errFallback

            const loteIds = [...new Set((fallbackData || []).map(d => d.lote_id).filter(Boolean))]
            let mapLotes = {}
            if (loteIds.length > 0) {
                const { data: lotesData } = await supabase
                    .from('lotes')
                    .select('id, numero_lote')
                    .in('id', loteIds)

                if (lotesData) {
                    lotesData.forEach(l => { mapLotes[l.id] = l.numero_lote })
                }
            }

            detalles = (fallbackData || []).map(d => ({
                ...d,
                lotes: d.lote_id ? { numero_lote: mapLotes[d.lote_id] || '--' } : null
            }))
        } else {
            detalles = detData || []
        }

        tbody.innerHTML = ''
        if (detalles.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" class="p-4 text-center text-gray-500">No hay renglones para esta compra.</td></tr>'
            return
        }

        let detallesHtml = ''
        detalles.forEach(d => {
            const subtotal = Number(d.subtotal) || 0
            detallesHtml += `
                <tr class="hover:bg-gray-50">
                    <td class="p-3 font-semibold text-gray-800">${d.productos?.nombre || 'Producto eliminado'}</td>
                    <td class="p-3 font-mono font-bold text-gray-600">${d.numero_lote || d.lotes?.numero_lote || '--'}</td>
                    <td class="p-3 text-right font-bold text-gray-700">${d.cantidad} ${d.productos?.unidad_base || ''}</td>
                    <td class="p-3 text-right text-gray-600">Q${Number(d.precio_costo_unitario).toFixed(2)}</td>
                    <td class="p-3 text-right font-extrabold text-blue-700">Q${subtotal.toFixed(2)}</td>
                </tr>
            `
        })
        tbody.innerHTML = detallesHtml

    } catch (err) {
        console.error("Error al cargar detalles de la compra:", err.message || err, err)
        generalEl.innerHTML = `<span class="text-red-500">Error cargando detalles: ${err.message || 'Error desconocido'}</span>`
    }
}

// 5B. Editar o anular una compra (con PIN y motivo, ver edicion.js)
async function editarCompra(compra) {
    const { abrir, campo, numero, rejilla, casilla, nodo } = window.Edicion
    const { data, error } = await supabase
        .from('detalle_compras')
        .select('*, productos (nombre, unidad_base)')
        .eq('compra_id', compra.id)
    if (error) {
        alert('No se pudieron cargar los renglones de la compra: ' + error.message)
        return
    }

    const proveedor = campo({
        etiqueta: 'Proveedor', valor: compra.proveedor_id || '',
        opciones: [['', 'Selecciona el proveedor...'], ...listProveedores.map(p => [p.id, p.nombre])]
    })
    const comprobante = campo({ etiqueta: 'No. factura / comprobante', valor: compra.no_comprobante, maxlength: 60 })
    const anular = casilla('Anular toda la compra: sus productos salen del inventario y queda en Q0.00')

    const lineas = (data || []).filter(d => Number(d.cantidad) > 0).map(d => ({
        d,
        cantidad: campo({ etiqueta: `Cantidad (${d.productos?.unidad_base || 'unidades'})`, tipo: 'number', valor: Number(d.cantidad), min: 0, step: 'any' }),
        costo: campo({ etiqueta: 'Costo unitario (Q)', tipo: 'number', valor: Number(d.precio_costo_unitario), min: 0, step: 'any' }),
        // Las compras viejas no guardaban el lote en el renglón.
        lote: d.numero_lote ? campo({ etiqueta: 'No. lote', valor: d.numero_lote, maxlength: 60 }) : null,
        vence: d.fecha_vencimiento ? campo({ etiqueta: 'Vence', tipo: 'date', valor: d.fecha_vencimiento }) : null
    }))

    const cuerpo = nodo('div', 'space-y-4')
    cuerpo.append(rejilla(proveedor.el, comprobante.el))
    lineas.forEach(l => {
        const caja = nodo('fieldset', 'rounded-2xl border border-slate-200 dark:border-slate-700 p-4')
        const campos = nodo('div', 'grid grid-cols-2 sm:grid-cols-4 gap-3')
        campos.append(...[l.cantidad, l.costo, l.lote, l.vence].filter(Boolean).map(c => c.el))
        caja.append(nodo('legend', 'px-2 text-sm font-bold', l.d.productos?.nombre || 'Producto'), campos)
        cuerpo.append(caja)
    })
    const total = nodo('p', 'text-right text-sm font-bold')
    total.id = 'edicion-total'
    cuerpo.append(nodo('p', 'text-xs text-slate-500 dark:text-slate-400', 'Para quitar un renglón, pon su cantidad en 0.'), total, anular.el)

    const pintarTotal = () => {
        const suma = anular.input.checked ? 0 : lineas.reduce((t, l) =>
            t + Math.round((numero(l.cantidad.input) || 0) * (numero(l.costo.input) || 0) * 100) / 100, 0)
        total.textContent = `Total: Q${Number(compra.total).toFixed(2)} → Q${suma.toFixed(2)}`
        cuerpo.querySelectorAll('input:not(#edicion-anular), select').forEach(i => { i.disabled = anular.input.checked })
    }
    cuerpo.addEventListener('input', pintarTotal)
    pintarTotal()

    const camposDe = l => [l.cantidad, l.costo, l.lote, l.vence].filter(Boolean)
    abrir({
        titulo: '✏️ Editar compra',
        resumen: `Comprobante ${compra.no_comprobante || 'S/N'} del ${new Date(compra.created_at).toLocaleDateString('es-GT')}`,
        cuerpo,
        faltantes: () => {
            if (anular.input.checked) return []
            const falta = []
            if (!proveedor.input.value) falta.push({ texto: 'Elegir el proveedor', campo: proveedor.input })
            if (!comprobante.input.value.trim()) falta.push({ texto: 'Escribir el número de comprobante', campo: comprobante.input })
            lineas.forEach(l => {
                const de = ` de ${l.d.productos?.nombre || 'un producto'}`
                if (numero(l.cantidad.input) === null) falta.push({ texto: 'Escribir la cantidad' + de, campo: l.cantidad.input })
                if (numero(l.costo.input) === null) falta.push({ texto: 'Escribir el costo' + de, campo: l.costo.input })
                if (l.lote && !l.lote.input.value.trim()) falta.push({ texto: 'Escribir el número de lote' + de, campo: l.lote.input })
                if (l.vence && !l.vence.input.value) falta.push({ texto: 'Elegir la fecha de vencimiento' + de, campo: l.vence.input })
            })
            if (falta.length === 0 && ![proveedor, comprobante, ...lineas.flatMap(camposDe)].some(c => c.cambio())) {
                falta.push({ texto: 'Cambiar al menos un dato de la compra', campo: proveedor.input })
            }
            return falta
        },
        guardar: ({ pin, motivo }) => {
            const cambios = {}
            if (anular.input.checked) {
                cambios.anular = true
            } else {
                if (proveedor.cambio()) cambios.proveedor_id = proveedor.input.value
                if (comprobante.cambio()) cambios.no_comprobante = comprobante.input.value.trim()
                cambios.items = lineas.filter(l => camposDe(l).some(c => c.cambio())).map(l => ({
                    id: l.d.id,
                    ...(l.cantidad.cambio() && { cantidad: numero(l.cantidad.input) }),
                    ...(l.costo.cambio() && { costo: numero(l.costo.input) }),
                    ...(l.lote?.cambio() && { numero_lote: l.lote.input.value.trim() }),
                    ...(l.vence?.cambio() && { fecha_vencimiento: l.vence.input.value })
                }))
            }
            return supabase.rpc('editar_compra', { p_compra_id: compra.id, p_cambios: cambios, p_pin: pin, p_motivo: motivo })
        },
        alGuardar: cargarCompras
    })
}

// 6. Tabs Toggles
const btnTabCompras = document.getElementById('btn-tab-compras')
const btnTabProv = document.getElementById('btn-tab-proveedores')
const viewCompras = document.getElementById('view-compras')
const viewProv = document.getElementById('view-proveedores')

btnTabCompras?.addEventListener('click', () => {
    btnTabCompras.className = 'py-2.5 px-4 font-bold text-sm border-b-2 border-green-700 text-green-800'
    btnTabProv.className = 'py-2.5 px-4 font-bold text-sm border-b-2 border-transparent text-gray-500 hover:text-gray-800'
    viewCompras.classList.remove('hidden')
    viewProv.classList.add('hidden')
})

btnTabProv?.addEventListener('click', () => {
    btnTabProv.className = 'py-2.5 px-4 font-bold text-sm border-b-2 border-green-700 text-green-800'
    btnTabCompras.className = 'py-2.5 px-4 font-bold text-sm border-b-2 border-transparent text-gray-500 hover:text-gray-800'
    viewProv.classList.remove('hidden')
    viewCompras.classList.add('hidden')
})

// 7. Modales Handlers
const modalProv = document.getElementById('modal-proveedor')
const modalCompra = document.getElementById('modal-compra')
const modalDetalle = document.getElementById('modal-detalle-compra')

document.getElementById('btn-nuevo-proveedor')?.addEventListener('click', () => modalProv.classList.remove('hidden'))
document.getElementById('btn-cerrar-modal-prov')?.addEventListener('click', () => modalProv.classList.add('hidden'))
document.getElementById('btn-cerrar-modal-prov-x')?.addEventListener('click', () => modalProv.classList.add('hidden'))

document.getElementById('btn-nuevo-compra')?.addEventListener('click', () => {
    itemsCargadosCompra = []
    renderTablaItemsCompra()
    document.getElementById('compra-no-comprobante').value = ''
    document.getElementById('compra-proveedor-id').value = ''
    modalCompra.classList.remove('hidden')
})
document.getElementById('btn-cerrar-modal-compra')?.addEventListener('click', () => modalCompra.classList.add('hidden'))
document.getElementById('btn-cerrar-modal-compra-x')?.addEventListener('click', () => modalCompra.classList.add('hidden'))

document.getElementById('btn-cerrar-modal-detalle')?.addEventListener('click', () => modalDetalle.classList.add('hidden'))
document.getElementById('btn-cerrar-modal-detalle-x')?.addEventListener('click', () => modalDetalle.classList.add('hidden'))

// Escuchar tecla Escape
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        // Cerrar solo el de arriba: no perder la compra que está en curso.
        if (!modalProductoCompra.classList.contains('hidden')) {
            cerrarModalProductoCompra()
            return
        }
        modalProv.classList.add('hidden')
        modalCompra.classList.add('hidden')
        modalDetalle.classList.add('hidden')
    }
})

// 7B. Nuevo producto sin salir de la compra
const modalProductoCompra = document.getElementById('modal-producto-compra')
const formProductoCompra = document.getElementById('form-producto-compra')
const selectorCategoriaCompra = window.ProductoComun.crearSelectorCategoria(document.getElementById('nuevo-prod-categoria'), supabase)

function cerrarModalProductoCompra() {
    modalProductoCompra.classList.add('hidden')
    modalProductoCompra.classList.remove('flex')
    document.getElementById('btn-nuevo-producto-compra').focus()
}

document.getElementById('btn-nuevo-producto-compra')?.addEventListener('click', () => {
    formProductoCompra.reset()
    selectorCategoriaCompra.recargar()
    modalProductoCompra.classList.remove('hidden')
    modalProductoCompra.classList.add('flex')
    document.getElementById('nuevo-prod-nombre').focus()
})
document.getElementById('btn-cerrar-producto-compra')?.addEventListener('click', cerrarModalProductoCompra)
document.getElementById('btn-cerrar-producto-compra-x')?.addEventListener('click', cerrarModalProductoCompra)

formProductoCompra?.addEventListener('submit', async (e) => {
    e.preventDefault()

    const btn = document.getElementById('btn-guardar-producto-compra')
    const textoOrig = btn.textContent
    btn.textContent = 'Guardando...'
    btn.disabled = true

    const nombre = document.getElementById('nuevo-prod-nombre').value.trim()
    const unidad = document.getElementById('nuevo-prod-unidad').value
    const costo = parseFloat(document.getElementById('nuevo-prod-costo').value) || 0

    try {
        const { data: { session } } = await supabase.auth.getSession()
        const file = document.getElementById('nuevo-prod-imagen').files?.[0]
        const imagenUrl = file ? await window.ProductoComun.subirImagenProducto(supabase, file) : null

        // Stock 0 y sin lote a propósito: registrar_entrada_compra suma la
        // existencia y crea el lote; ponerlos aquí los contaría dos veces.
        const { data: productoId, error } = await supabase.rpc('crear_producto_completo', {
            p_nombre: nombre,
            p_unidad_base: unidad,
            p_usuario_id: session?.user?.id || null,
            p_codigo_barras: document.getElementById('nuevo-prod-codigo').value.trim() || null,
            p_categoria: selectorCategoriaCompra.valor(),
            p_stock_base: 0,
            p_precio_costo: costo,
            p_precio_venta: parseFloat(document.getElementById('nuevo-prod-precio').value) || 0,
            p_imagen_url: imagenUrl,
            p_es_afecto_iva: document.getElementById('nuevo-prod-afecto-iva').value !== 'false',
            p_numero_lote: null,
            p_fecha_vencimiento: null
        })

        if (error) throw error

        // Dejarlo elegido para seguir con lote, vencimiento y cantidad.
        listProductos.push({ id: productoId, nombre, unidad_base: unidad })
        listProductos.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
        renderOpcionesProductos()
        document.getElementById('item-producto-id').value = productoId
        document.getElementById('item-costo').value = costo
        cerrarModalProductoCompra()
        document.getElementById('item-numero-lote').focus()

    } catch (err) {
        console.error("Error al registrar producto:", err)
        alert("Error al registrar producto: " + (err.message || err))
    } finally {
        btn.textContent = textoOrig
        btn.disabled = false
    }
})

// Submit Formulario Proveedor
document.getElementById('form-proveedor')?.addEventListener('submit', async (e) => {
    e.preventDefault()

    const btn = document.getElementById('btn-guardar-proveedor')
    const textoOrig = btn.textContent
    btn.textContent = 'Guardando...'
    btn.disabled = true

    const nombre = document.getElementById('prov-nombre').value.trim()
    const nit = document.getElementById('prov-nit').value.trim() || 'CF'
    const telefono = document.getElementById('prov-telefono').value.trim()
    const contacto = document.getElementById('prov-contacto').value.trim()
    const direccion = document.getElementById('prov-direccion').value.trim()

    try {
        const { error } = await supabase
            .from('proveedores')
            .insert([{
                nombre,
                nit,
                telefono,
                direccion,
                contacto_nombre: contacto
            }])

        if (error) throw error

        alert('¡Proveedor registrado con éxito!')
        document.getElementById('form-proveedor').reset()
        modalProv.classList.add('hidden')
        await cargarProveedores()

    } catch (err) {
        console.error("Error al registrar proveedor:", err)
        alert("Error al registrar proveedor: " + (err.message || err))
    } finally {
        btn.textContent = textoOrig
        btn.disabled = false
    }
})

// 8. Manejo de Items dentro de la Compra
document.getElementById('form-item-compra')?.addEventListener('submit', (e) => {
    e.preventDefault()

    const selectProd = document.getElementById('item-producto-id')
    const productoId = selectProd.value
    const numeroLote = document.getElementById('item-numero-lote').value.trim()
    const fechaVencimiento = document.getElementById('item-fecha-vencimiento').value
    const cantidad = parseFloat(document.getElementById('item-cantidad').value) || 0
    const costoUnitario = parseFloat(document.getElementById('item-costo').value) || 0

    if (!productoId) {
        alert("Selecciona un producto.")
        return
    }
    if (!numeroLote) {
        alert("Ingresa el número de lote.")
        return
    }
    if (!fechaVencimiento) {
        alert("Selecciona la fecha de vencimiento.")
        return
    }
    if (cantidad <= 0) {
        alert("La cantidad debe ser mayor a 0.")
        return
    }
    if (costoUnitario <= 0) {
        alert("El costo unitario debe ser mayor a 0.")
        return
    }

    const prodObj = listProductos.find(p => p.id === productoId)
    const subtotal = cantidad * costoUnitario

    // Agregar al estado temporal de items de compra
    itemsCargadosCompra.push({
        producto_id: productoId,
        nombre_producto: prodObj?.nombre || 'Producto',
        numero_lote: numeroLote,
        fecha_vencimiento: fechaVencimiento,
        cantidad: cantidad,
        precio_costo_unitario: costoUnitario,
        subtotal: subtotal
    })

    // Limpiar formulario de item
    document.getElementById('item-producto-id').value = ''
    document.getElementById('item-numero-lote').value = ''
    document.getElementById('item-fecha-vencimiento').value = ''
    document.getElementById('item-cantidad').value = ''
    document.getElementById('item-costo').value = ''

    renderTablaItemsCompra()
})

// Renderizar tabla temporal de items agregados
function renderTablaItemsCompra() {
    const tbody = document.getElementById('tabla-items-compra')
    const labelTotal = document.getElementById('total-compra-label')

    tbody.innerHTML = ''

    if (itemsCargadosCompra.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" class="p-4 text-center text-gray-400 italic">No hay productos agregados a esta compra.</td></tr>'
        labelTotal.textContent = 'Q0.00'
        return
    }

    let total = 0
    let itemsHtml = ''

    itemsCargadosCompra.forEach((item, idx) => {
        total += item.subtotal
        itemsHtml += `
            <tr class="hover:bg-gray-50">
                <td class="p-3 font-semibold text-gray-800">${item.nombre_producto}</td>
                <td class="p-3 font-mono font-bold text-gray-600">${item.numero_lote}</td>
                <td class="p-3 font-mono text-gray-500">${item.fecha_vencimiento}</td>
                <td class="p-3 text-right font-bold text-gray-700">${item.cantidad}</td>
                <td class="p-3 text-right text-gray-600">Q${item.precio_costo_unitario.toFixed(2)}</td>
                <td class="p-3 text-right font-extrabold text-blue-700">Q${item.subtotal.toFixed(2)}</td>
                <td class="p-3 text-center">
                    <button class="btn-quitar-item-compra text-red-600 hover:text-red-800 font-bold text-xs" data-idx="${idx}">&times; Quitar</button>
                </td>
            </tr>
        `
    })

    tbody.innerHTML = itemsHtml
    labelTotal.textContent = `Q${total.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

    // Deletion Listeners
    tbody.querySelectorAll('.btn-quitar-item-compra').forEach(btn => {
        btn.addEventListener('click', () => {
            const index = parseInt(btn.getAttribute('data-idx'))
            itemsCargadosCompra.splice(index, 1)
            renderTablaItemsCompra()
        })
    })
}

// 9. Ejecutar RPC registrar_entrada_compra (Guardar todo)
document.getElementById('btn-guardar-compra')?.addEventListener('click', async () => {
    const proveedorId = document.getElementById('compra-proveedor-id').value
    const noComprobante = document.getElementById('compra-no-comprobante').value.trim()

    if (!proveedorId) {
        alert("⚠️ Por favor selecciona el proveedor.")
        return
    }
    if (!noComprobante) {
        alert("⚠️ Por favor ingresa el número de factura/comprobante.")
        return
    }
    if (itemsCargadosCompra.length === 0) {
        alert("⚠️ Agrega al menos un producto a la compra antes de guardar.")
        return
    }

    const btn = document.getElementById('btn-guardar-compra')
    const textoOrig = btn.textContent
    btn.textContent = 'Guardando Compra...'
    btn.disabled = true

    try {
        const { data: { session } } = await supabase.auth.getSession()

        const totalCompra = itemsCargadosCompra.reduce((sum, item) => sum + item.subtotal, 0)

        // Limpiar nombres auxiliares del JSON para que coincida exactamente con la firma de BD
        const itemsList = itemsCargadosCompra.map(i => ({
            producto_id: i.producto_id,
            numero_lote: i.numero_lote,
            fecha_vencimiento: i.fecha_vencimiento,
            cantidad: i.cantidad,
            precio_costo_unitario: i.precio_costo_unitario,
            subtotal: i.subtotal
        }))

        const { data: compraId, error } = await supabase.rpc('registrar_entrada_compra', {
            p_proveedor_id: proveedorId,
            p_no_comprobante: noComprobante,
            p_total: totalCompra,
            p_usuario_id: session?.user?.id || null,
            p_items: itemsList
        })

        if (error) throw error

        alert('¡Compra registrada exitosamente! Se actualizaron los lotes, costos globales y Kardex de inventario.')
        modalCompra.classList.add('hidden')
        itemsCargadosCompra = []
        renderTablaItemsCompra()

        await cargarCompras()

    } catch (err) {
        console.error("Error al registrar compra:", err)
        alert("Error al registrar compra: " + (err.message || err))
    } finally {
        btn.textContent = textoOrig
        btn.disabled = false
    }
})

// Logout
document.getElementById('btn-logout')?.addEventListener('click', async () => {
    await window.AuthGuard.cerrarSesion(supabase)
    window.location.href = 'index.html'
})

// Inicializar
validarAcceso()
