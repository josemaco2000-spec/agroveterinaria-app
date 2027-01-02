const { createClient } = window.supabase

const supabaseUrl = 'https://tioqayfuqigkrakxlecx.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRpb3FheWZ1cWlna3Jha3hsZWN4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxNTE5NDksImV4cCI6MjEwMTcyNzk0OX0.HD_36_xe7Ms7_K0hefJ_H3vKx1SPnmvMeML55kcINUI'
const supabase = createClient(supabaseUrl, supabaseKey)

// Estado Global
let listProveedores = []
let listProductos = []
let listCompras = []
let proveedoresDe = new Map() // producto_id -> proveedores que lo han surtido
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
        cargarCompras(),
        cargarProveedoresPorProducto()
    ])
}

// 2. Cargar Proveedores
async function cargarProveedores() {
    const tbody = document.getElementById('tabla-proveedores')
    const selectProv = document.getElementById('compra-proveedor-id')
    tbody.innerHTML = UI.filasCarga(5)

    try {
        const { data: proveedores, error } = await window.Conexion.leerTodo(() => supabase
            .from('proveedores')
            .select('*')
            .order('nombre', { ascending: true })
            .order('id'))

        if (error) throw error

        listProveedores = proveedores || []
        tbody.innerHTML = ''

        if (selectProv) {
            selectProv.innerHTML = '<option value="">Selecciona el proveedor...</option>'
        }

        if (listProveedores.length === 0) {
            tbody.innerHTML = UI.filaVacia(5, 'Sin proveedores registrados', 'Agrega el primero para poder registrar compras.', 'compra')
            return
        }

        let proveedoresHtml = ''
        listProveedores.forEach(p => {
            // Rellenar tabla
            const dato = (v, sin) => v ? UI.esc(v) : `<span class="text-ink-3">${sin}</span>`
            proveedoresHtml += `
                <tr>
                    <td class="main">${UI.esc(p.nombre)}</td>
                    <td>${UI.esc(p.nit || 'CF')}</td>
                    <td class="whitespace-nowrap">${dato(p.telefono, 'Sin teléfono')}</td>
                    <td>${dato(p.contacto_nombre, 'Sin contacto')}</td>
                    <td>${dato(p.direccion, 'Sin dirección')}</td>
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
        tbody.innerHTML = UI.filaError(5, UI.esc(err.message))
    }
}

// 3. Cargar Productos para el Formulario de Items
async function cargarProductos() {
    const selectProd = document.getElementById('item-producto-id')
    if (!selectProd) return

    try {
        const { data: productos, error } = await window.Conexion.leerTodo(() => supabase
            .from('productos')
            .select('*')
            .order('nombre', { ascending: true })
            .order('id'))

        if (error) throw error

        listProductos = (productos || []).filter(p => p.activo !== false)
        renderOpcionesProductos()
    } catch (err) {
        console.error("Error cargando productos:", err)
    }
}

function renderOpcionesProductos() {
    const selectProd = document.getElementById('item-producto-id')
    const elegido = selectProd.value
    const proveedorId = document.getElementById('compra-proveedor-id').value
    const opciones = (lista) => lista.map(p => `<option value="${UI.esc(p.id)}">${UI.esc(`${p.nombre} (${p.unidad_base})`)}</option>`).join('')

    // Primero lo que ya se le ha comprado al proveedor elegido; el resto sigue disponible.
    const suyos = proveedorId ? listProductos.filter(p => proveedoresDe.get(p.id)?.has(proveedorId)) : []
    selectProd.innerHTML = '<option value="">Selecciona el producto...</option>' + (suyos.length
        ? `<optgroup label="Comprados a este proveedor">${opciones(suyos)}</optgroup><optgroup label="Otros productos">${opciones(listProductos.filter(p => !suyos.includes(p)))}</optgroup>`
        : opciones(listProductos))
    selectProd.value = listProductos.some(p => p.id === elegido) ? elegido : ''
}

// Si falla, la lista de productos solo queda sin agrupar.
async function cargarProveedoresPorProducto() {
    try {
        proveedoresDe = await window.ProductoComun.proveedoresPorProducto(supabase)
        renderOpcionesProductos()
    } catch (err) {
        console.warn('Productos sin agrupar por proveedor:', err)
    }
}
document.getElementById('compra-proveedor-id').addEventListener('change', renderOpcionesProductos)

// 4. Cargar Historial de Compras
async function cargarCompras() {
    const tbody = document.getElementById('tabla-compras')
    tbody.innerHTML = UI.filasCarga(6)

    try {
        const { data: compras, error } = await window.Conexion.leerTodo(() => supabase
            .from('compras')
            .select(`
                *,
                proveedores (
                    nombre
                )
            `)
            .order('created_at', { ascending: false })
            .order('id'))

        if (error) throw error

        listCompras = compras || []
        const filtro = document.getElementById('filtro-compras-proveedor')
        const elegido = filtro.value
        const nombres = new Map(listCompras.filter(c => c.proveedor_id).map(c => [c.proveedor_id, c.proveedores?.nombre || 'Proveedor dado de baja']))
        filtro.innerHTML = '<option value="">Todos los proveedores</option>' + [...nombres]
            .sort((a, b) => a[1].localeCompare(b[1], 'es'))
            .map(([id, nombre]) => `<option value="${UI.esc(id)}">${UI.esc(nombre)}</option>`).join('')
        filtro.value = nombres.has(elegido) ? elegido : ''
        pintarCompras()
    } catch (err) {
        console.error("Error al cargar historial:", err)
        document.getElementById('total-compras-count').textContent = ''
        tbody.innerHTML = UI.filaError(6, UI.esc(err.message))
    }
}

function pintarCompras() {
    const tbody = document.getElementById('tabla-compras')
    const proveedorId = document.getElementById('filtro-compras-proveedor').value
    const compras = proveedorId ? listCompras.filter(c => c.proveedor_id === proveedorId) : listCompras
    const total = `${listCompras.length} compra${listCompras.length === 1 ? '' : 's'}`
    document.getElementById('total-compras-count').textContent = proveedorId ? `${compras.length} de ${total}` : total

    if (compras.length === 0) {
        tbody.innerHTML = UI.filaVacia(6, 'Sin compras registradas', 'Al registrar una compra, sus productos entran al inventario.', 'compra')
        return
    }

    let comprasHtml = ''
    compras.forEach(c => {
        const fechaStr = new Date(c.created_at).toLocaleString('es-GT', { dateStyle: 'medium', timeStyle: 'short' })

        comprasHtml += `
            <tr class="${c.anulada_en ? 'is-void' : ''}">
                <td class="whitespace-nowrap">${fechaStr}</td>
                <td class="main">${UI.esc(c.proveedores?.nombre || 'Proveedor dado de baja')}</td>
                <td>${UI.esc(c.no_comprobante || 'S/N')}</td>
                <td>${c.anulada_en ? '<span class="badge badge-danger">Anulada</span>' : '<span class="badge badge-ok">Recibida</span>'}</td>
                <td class="num main">${UI.dinero(c.total)}</td>
                <td class="acts">
                    <button type="button" class="btn-ver-detalle btn btn-ghost btn-sm" data-id="${c.id}">Detalle</button>
                    ${c.anulada_en ? '' : `<button type="button" class="btn-editar-compra btn btn-secondary btn-sm" data-id="${c.id}">Editar</button>`}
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
}
document.getElementById('filtro-compras-proveedor').addEventListener('change', pintarCompras)

// 5. Detalles de una Compra Específica (Modal Ver Renglones)
async function abrirDetalleCompra(compraId) {
    const modal = document.getElementById('modal-detalle-compra')
    const generalEl = document.getElementById('detalle-compra-general')
    const tbody = document.getElementById('tabla-detalle-compra-rows')

    modal.classList.remove('hidden')
    generalEl.innerHTML = '<div><span class="skeleton w-1/2"></span></div>'
    tbody.innerHTML = UI.filasCarga(5, 3)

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
            <div><dt>Proveedor</dt><dd>${UI.esc(compra.proveedores?.nombre || 'Proveedor dado de baja')}, NIT ${UI.esc(compra.proveedores?.nit || 'CF')}</dd></div>
            <div><dt>Comprobante</dt><dd>${UI.esc(compra.no_comprobante || 'Sin número')}</dd></div>
            <div><dt>Fecha de ingreso</dt><dd>${fechaFmt}</dd></div>
            ${compra.anulada_en ? '<div><dt>Estado</dt><dd><span class="badge badge-danger">Anulada</span></dd></div>' : ''}
            <div class="ledger-total"><dt>Total</dt><dd>${UI.dinero(compra.total)}</dd></div>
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
            tbody.innerHTML = UI.filaVacia(5, 'Esta compra no tiene productos', '', 'producto')
            return
        }

        let detallesHtml = ''
        detalles.forEach(d => {
            detallesHtml += `
                <tr>
                    <td class="main">${UI.esc(d.productos?.nombre || 'Producto eliminado')}</td>
                    <td>${UI.esc(d.numero_lote || d.lotes?.numero_lote || '--')}</td>
                    <td class="num">${d.cantidad} <span class="sub">${UI.esc(d.productos?.unidad_base || '')}</span></td>
                    <td class="num">${UI.dinero(d.precio_costo_unitario)}</td>
                    <td class="num main">${UI.dinero(d.subtotal)}</td>
                </tr>
            `
        })
        tbody.innerHTML = detallesHtml

    } catch (err) {
        console.error("Error al cargar detalles de la compra:", err.message || err, err)
        generalEl.innerHTML = ''
        tbody.innerHTML = UI.filaError(5, UI.esc(err.message || 'Error desconocido'))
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
        const caja = nodo('fieldset', 'rounded-lg border border-line px-4 pb-4 pt-2')
        const campos = nodo('div', 'grid grid-cols-2 items-end gap-3 sm:grid-cols-4')
        campos.append(...[l.cantidad, l.costo, l.lote, l.vence].filter(Boolean).map(c => c.el))
        caja.append(nodo('legend', '-ml-1 px-1 font-semibold', l.d.productos?.nombre || 'Producto'), campos)
        cuerpo.append(caja)
    })
    const total = nodo('p', 'text-right text-lg font-semibold')
    total.id = 'edicion-total'
    cuerpo.append(nodo('p', 'hint', 'Para quitar un renglón, pon su cantidad en 0.'), total, anular.el)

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
        titulo: 'Editar compra',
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

function elegirPestana(verCompras) {
    ;[[btnTabCompras, viewCompras, verCompras], [btnTabProv, viewProv, !verCompras]].forEach(([tab, vista, activa]) => {
        tab.classList.toggle('is-active', activa)
        tab.setAttribute('aria-selected', String(activa))
        vista.classList.toggle('hidden', !activa)
    })
}

btnTabCompras?.addEventListener('click', () => elegirPestana(true))
btnTabProv?.addEventListener('click', () => elegirPestana(false))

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
    renderOpcionesProductos()
    modalCompra.classList.remove('hidden')
})
// Con productos ya agregados, salir pide confirmación: se perdería lo escrito.
async function cerrarModalCompra() {
    if (modalCompra.classList.contains('hidden')) return
    if (itemsCargadosCompra.length > 0 && !await UI.confirmar({
        titulo: '¿Descartar esta compra?',
        detalle: 'Los productos agregados no se han guardado.',
        aceptar: 'Descartar compra'
    })) return
    modalCompra.classList.add('hidden')
}
document.getElementById('btn-cerrar-modal-compra')?.addEventListener('click', cerrarModalCompra)
document.getElementById('btn-cerrar-modal-compra-x')?.addEventListener('click', cerrarModalCompra)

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
        cerrarModalCompra()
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
    btn.textContent = 'Guardando…'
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

        await window.ProductoComun.guardarAvisoDeAlta(supabase, productoId, document.getElementById('nuevo-prod-aviso'))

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
    btn.textContent = 'Guardando…'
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

        UI.aviso('Proveedor registrado.')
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

    const pedir = (campo, mensaje) => { UI.aviso(mensaje, 'error'); document.getElementById(campo).focus() }
    if (!productoId) return pedir('item-producto-id', 'Selecciona un producto.')
    if (!numeroLote) return pedir('item-numero-lote', 'Ingresa el número de lote.')
    if (!fechaVencimiento) return pedir('item-fecha-vencimiento', 'Selecciona la fecha de vencimiento.')
    if (cantidad <= 0) return pedir('item-cantidad', 'La cantidad debe ser mayor a 0.')
    if (costoUnitario <= 0) return pedir('item-costo', 'El costo unitario debe ser mayor a 0.')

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
    document.getElementById('item-producto-id').focus()
})

// Renderizar tabla temporal de items agregados
function renderTablaItemsCompra() {
    const tbody = document.getElementById('tabla-items-compra')
    const labelTotal = document.getElementById('total-compra-label')

    tbody.innerHTML = ''

    if (itemsCargadosCompra.length === 0) {
        tbody.innerHTML = UI.filaVacia(7, 'Agrega los productos de la factura', 'El total se calcula con cada renglón.', 'producto')
        labelTotal.textContent = 'Q0.00'
        return
    }

    let total = 0
    let itemsHtml = ''

    itemsCargadosCompra.forEach((item, idx) => {
        total += item.subtotal
        itemsHtml += `
            <tr>
                <td class="main">${UI.esc(item.nombre_producto)}</td>
                <td>${UI.esc(item.numero_lote)}</td>
                <td class="whitespace-nowrap">${UI.fecha(item.fecha_vencimiento)}</td>
                <td class="num">${item.cantidad}</td>
                <td class="num">${UI.dinero(item.precio_costo_unitario)}</td>
                <td class="num main">${UI.dinero(item.subtotal)}</td>
                <td class="acts"><button type="button" class="btn-quitar-item-compra btn btn-danger-ghost btn-sm" data-idx="${idx}" aria-label="Quitar ${UI.esc(item.nombre_producto)}">Quitar</button></td>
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

    const pedir = (campo, mensaje) => { UI.aviso(mensaje, 'error'); document.getElementById(campo).focus() }
    if (!proveedorId) return pedir('compra-proveedor-id', 'Selecciona el proveedor.')
    if (!noComprobante) return pedir('compra-no-comprobante', 'Ingresa el número de factura o comprobante.')
    if (itemsCargadosCompra.length === 0) return pedir('item-producto-id', 'Agrega al menos un producto a la compra.')

    // El servidor no impide repetir una factura: se pregunta antes.
    const igual = (a, b) => (a || '').trim().toLowerCase() === b.toLowerCase()
    const repetida = listCompras.find(c => !c.anulada_en && c.proveedor_id === proveedorId && igual(c.no_comprobante, noComprobante))
    if (repetida && !await UI.confirmar({
        titulo: 'Este comprobante ya está registrado',
        detalle: `${noComprobante} de este proveedor se ingresó el ${new Date(repetida.created_at).toLocaleDateString('es-GT')} por ${UI.dinero(repetida.total)}. Si lo guardas otra vez, los productos entran dos veces al inventario.`,
        aceptar: 'Guardar de todos modos'
    })) return

    const btn = document.getElementById('btn-guardar-compra')
    const textoOrig = btn.textContent
    btn.textContent = 'Guardando…'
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

        UI.aviso('Compra registrada. Se actualizaron lotes, costos y Kardex.')
        modalCompra.classList.add('hidden')
        itemsCargadosCompra = []
        renderTablaItemsCompra()

        await Promise.all([cargarCompras(), cargarProveedoresPorProducto()])

    } catch (err) {
        console.error("Error al registrar compra:", err)
        if (window.Conexion.esFalloDeRed(err)) {
            // La ventana queda abierta con lo escrito; la lista ya muestra si entró.
            await cargarCompras()
            alert(window.Conexion.avisoSinRespuesta('la compra'))
        } else alert("Error al registrar compra: " + (err.message || err))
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
