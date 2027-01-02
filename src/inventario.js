const { createClient } = window.supabase

const supabaseUrl = 'https://tioqayfuqigkrakxlecx.supabase.co'
const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRpb3FheWZ1cWlna3Jha3hsZWN4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxNTE5NDksImV4cCI6MjEwMTcyNzk0OX0.HD_36_xe7Ms7_K0hefJ_H3vKx1SPnmvMeML55kcINUI'
const supabase = createClient(supabaseUrl, supabaseKey)

// Validar que sea el Dueño (Admin) el que está aquí
async function validarAcceso() {
    try {
        const datos = await window.AuthGuard.requireSession(supabase, {
            rolPermitido: 'admin',
            redirectRolInvalido: 'pos.html',
        })
        if (!datos) return

        const userInfoEl = document.getElementById('usuario-info') || document.getElementById('user-email')
        if (userInfoEl) {
            userInfoEl.textContent = datos.nombre_completo || datos.email || 'Usuario Campo Alto'
        }

        cargarInventario()
    } catch (err) {
        console.error("Error en validarAcceso:", err)
        const userInfoEl = document.getElementById('usuario-info') || document.getElementById('user-email')
        if (userInfoEl) {
            userInfoEl.textContent = 'Usuario Campo Alto'
        }
        cargarInventario()
    }
}

// ----------------------------------------------------
// ----------------------------------------------------
// LÓGICA DEL MODAL E IMAGEN
// ----------------------------------------------------
const modal = document.getElementById('modal-producto')
const btnNuevo = document.getElementById('btn-nuevo-producto')
const btnCerrar = document.getElementById('btn-cerrar-modal')
const btnCerrarX = document.getElementById('btn-cerrar-modal-x')

const dropzone = document.getElementById('dropzone-imagen')
const fileInput = document.getElementById('prod-imagen')
const previewContainer = document.getElementById('preview-imagen')

const defaultPreviewHtml = `${UI.icono('imagen')}Elegir una imagen PNG, JPG o WEBP`

function resetPreviewImagen() {
    if (previewContainer) previewContainer.innerHTML = defaultPreviewHtml
    if (fileInput) fileInput.value = ''
}

dropzone?.addEventListener('click', () => {
    fileInput?.click()
})

fileInput?.addEventListener('change', (e) => {
    const file = e.target.files?.[0]
    if (file) {
        const reader = new FileReader()
        reader.onload = (evt) => {
            if (previewContainer) {
                previewContainer.innerHTML = `<img src="${evt.target.result}" alt="" class="h-16 rounded border border-line object-cover"><span>${UI.esc(file.name)}</span>`
            }
        }
        reader.readAsDataURL(file)
    } else {
        resetPreviewImagen()
    }
})

const selectorCategoria = window.ProductoComun.crearSelectorCategoria(document.getElementById('prod-categoria'), supabase)

function abrirModal() {
    selectorCategoria.recargar()
    modal.classList.remove('hidden')
    modal.classList.add('flex')
}

function cerrarModal() {
    modal.classList.add('hidden')
    modal.classList.remove('flex')
    resetPreviewImagen()
}

btnNuevo?.addEventListener('click', abrirModal)
btnCerrar?.addEventListener('click', cerrarModal)
btnCerrarX?.addEventListener('click', cerrarModal)

// Cerrar modal al hacer clic en el fondo oscuro
modal?.addEventListener('click', (e) => {
    if (e.target === modal) cerrarModal()
})

// Cerrar modal al presionar la tecla Esc
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
        cerrarModal()
    }
})

// ----------------------------------------------------
// GUARDAR EL PRODUCTO (RPC atómica: crear_producto_completo)
// ----------------------------------------------------
document.getElementById('form-producto')?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const btnGuardar = document.getElementById('btn-guardar')
    const textoOriginal = btnGuardar.textContent
    btnGuardar.textContent = 'Guardando...'
    btnGuardar.disabled = true

    const nombre = document.getElementById('prod-nombre').value.trim()
    const codigo = document.getElementById('prod-codigo').value.trim() || null
    const categoria = selectorCategoria.valor()
    const unidad = document.getElementById('prod-unidad').value
    const stock = parseFloat(document.getElementById('prod-stock').value) || 0
    const costo = parseFloat(document.getElementById('prod-costo').value) || 0
    const precioVenta = parseFloat(document.getElementById('prod-precio-venta')?.value) || 0
    const esAfectoIva = document.getElementById('prod-afecto-iva')?.value !== 'false'
    const numeroLote = document.getElementById('prod-lote').value.trim()
    const fechaVencimiento = document.getElementById('prod-vencimiento').value

    try {
        const { data: { session } } = await supabase.auth.getSession()

        // Upload imagen si existe (Storage queda fuera de la RPC: es un recurso
        // externo a Postgres, no algo que una transacción de base de datos pueda revertir)
        let imagenUrl = null
        const file = fileInput?.files?.[0]
        if (file) {
            btnGuardar.textContent = 'Subiendo imagen...'
            imagenUrl = await window.ProductoComun.subirImagenProducto(supabase, file)
        }

        btnGuardar.textContent = 'Guardando producto...'

        // Producto + costo + lote inicial (si aplica) + movimiento Kardex +
        // presentación base, todo en UNA sola transacción del lado del servidor.
        // Si cualquier paso falla, Postgres revierte TODO: nunca queda un
        // producto con stock_base sin su respaldo correspondiente en el Kardex.
        const { data: productoId, error: errorRpc } = await supabase.rpc('crear_producto_completo', {
            p_nombre: nombre,
            p_unidad_base: unidad,
            p_usuario_id: session?.user?.id || null,
            p_codigo_barras: codigo,
            p_categoria: categoria,
            p_stock_base: stock,
            p_precio_costo: costo,
            p_precio_venta: precioVenta,
            p_imagen_url: imagenUrl,
            p_es_afecto_iva: esAfectoIva,
            p_numero_lote: numeroLote || null,
            p_fecha_vencimiento: fechaVencimiento || null
        })

        if (errorRpc) throw errorRpc
        await window.ProductoComun.guardarAvisoDeAlta(supabase, productoId, document.getElementById('prod-aviso'))

        UI.aviso(`${nombre} quedó registrado con su lote, costo y precio.`)
        document.getElementById('form-producto').reset()
        resetPreviewImagen()
        cerrarModal()
        cargarInventario()

    } catch (error) {
        console.error("Error al guardar producto:", error)
        alert("Hubo un error al guardar: " + (error.message || error))
    } finally {
        btnGuardar.textContent = textoOriginal
        btnGuardar.disabled = false
    }
})

// ----------------------------------------------------
// AUTO-REPARAR PRODUCTOS EXISTENTES SIN PRESENTACIÓN
// ----------------------------------------------------
async function asegurarPresentacionesDefecto() {
    try {
        const { data: productosSinPres } = await supabase
            .from('productos')
            .select(`
                id,
                unidad_base,
                productos_costos (precio_costo),
                presentaciones (id)
            `)

        if (!productosSinPres) return

        const aReparar = productosSinPres.filter(p => !p.presentaciones || p.presentaciones.length === 0)
        for (const p of aReparar) {
            const costo = costoDe(p)
            const precioVentaSugerido = costo > 0 ? (costo * 1.25) : 10
            const nombrePres = p.unidad_base ? (p.unidad_base.charAt(0).toUpperCase() + p.unidad_base.slice(1)) : 'Unidad'

            await supabase
                .from('presentaciones')
                .insert([{
                    producto_id: p.id,
                    nombre_presentacion: nombrePres,
                    factor_conversion: 1,
                    precio_venta: precioVentaSugerido
                }])
        }
    } catch (e) {
        console.warn("Auto-reparación de presentaciones:", e)
    }
}

// ----------------------------------------------------
// UTILIDAD: Formatear cantidades de peso
// Regla: unidad base 'libra' / 'lb' y cantidad >= 100 → mostrar en quintales
// ----------------------------------------------------
/**
 * @param {number} cantidad  – valor en la unidad base del producto
 * @param {string} unidadBase – ej. 'libra', 'lb', 'unidad', 'litro'…
 * @returns {string}  texto formateado, ej. "3.50 quintales" | "45.00 lb" | "12.00 unidades"
 */
function formatearPeso(cantidad, unidadBase) {
    const u = (unidadBase || '').toLowerCase().trim()
    const esLibra = u === 'libra' || u === 'libras' || u === 'lb'

    if (esLibra && cantidad > 99.99) {
        const qq = cantidad / 100
        const sufijo = qq === 1 ? 'quintal' : 'quintales'
        return `${qq.toFixed(2)} ${sufijo}`
    }

    // Otras unidades o libras < 100: formato numérico normal
    return `${cantidad.toFixed(2)} ${unidadBase}`
}

// ----------------------------------------------------
// CARGAR LA TABLA DE INVENTARIO
// ----------------------------------------------------
// Datos ya cargados y filtros de la tabla. Filtrar y ordenar no vuelve a
// consultar la base.
const { AVISO_GENERAL } = window.ProductoComun // para productos sin aviso propio
const DIAS_POR_VENCER = 90
const POR_PAGINA = 50
let filasInventario = []
let orden = { campo: null, sentido: 1 }
let pagina = 0

function formatearFecha(fecha) {
    if (!fecha) return ''
    const [anio, mes, dia] = String(fecha).slice(0, 10).split('-')
    return `${dia}/${mes}/${anio}`
}

function diasPara(fecha) {
    const hoy = new Date()
    hoy.setHours(0, 0, 0, 0)
    return Math.round((new Date(`${String(fecha).slice(0, 10)}T00:00`) - hoy) / 864e5)
}

async function cargarInventario() {
    const tbody = document.getElementById('tabla-productos')
    const countBadge = document.getElementById('total-productos-count')
    if (filasInventario.length === 0) tbody.innerHTML = UI.filasCarga(9, 8)
    countBadge.textContent = 'Cargando...'

    const { leerTodo } = window.Conexion
    try {
        await asegurarPresentacionesDefecto()

        const [{ data: stockUbicaciones }, { data: todos, error }, { data: lotes }, proveedoresDe, avisos] = await Promise.all([
            leerTodo(() => supabase.from('v_stock_productos_ubicacion').select('*').order('producto_id').order('ubicacion_id')),
            leerTodo(() => supabase
                .from('productos')
                .select(`
                    *,
                    productos_costos (precio_costo),
                    presentaciones (nombre_presentacion, factor_conversion, precio_venta, usable_en_venta)
                `)
                .order('created_at', { ascending: false })
                .order('id')),
            // Si esta consulta falla, la tabla solo queda sin vencimientos.
            leerTodo(() => supabase
                .from('lotes')
                .select('id, producto_id, fecha_vencimiento, stock_actual')
                .gt('stock_actual', 0)
                .order('fecha_vencimiento', { ascending: true })
                .order('id')),
            // Si falla, el filtro por proveedor queda deshabilitado y lo demás sigue.
            window.ProductoComun.proveedoresPorProducto(supabase).catch(err => {
                console.warn('Sin filtro por proveedor:', err)
                return null
            }),
            // Si falla, rige el aviso general y no se ofrece cambiarlo.
            window.ProductoComun.avisosDeStock(supabase).catch(err => {
                console.warn('Sin avisos por producto:', err)
                return null
            }),
        ])

        if (error) throw error

        const ubicacionesMap = {}
        ;(stockUbicaciones || []).forEach(s => {
            if (!ubicacionesMap[s.producto_id]) ubicacionesMap[s.producto_id] = {}
            ubicacionesMap[s.producto_id][s.ubicacion_nombre] = Number(s.stock_disponible) || 0
        })

        const vencePorProducto = {}
        ;(lotes || []).forEach(l => {
            const actual = vencePorProducto[l.producto_id]
            if (l.fecha_vencimiento && (!actual || l.fecha_vencimiento < actual)) vencePorProducto[l.producto_id] = l.fecha_vencimiento
        })

        // Los eliminados quedan de baja en la base, sin borrar su historial (migración 40).
        filasInventario = (todos || []).filter(p => p.activo !== false).map(prod => {
            const stock = Number(prod.stock_base) || 0
            const stockPos = ubicacionesMap[prod.id]?.['Área de Venta'] ?? 0
            const costo = costoDe(prod)
            const presentaciones = (prod.presentaciones || [])
                .filter(p => p.usable_en_venta !== false)
                .sort((a, b) => Number(a.factor_conversion) - Number(b.factor_conversion))
            const principal = presentaciones[0]
            const precio = principal ? Number(principal.precio_venta) || 0 : null
            const costoPresentacion = principal ? costo * (Number(principal.factor_conversion) || 1) : 0
            const vence = vencePorProducto[prod.id] || null
            const dias = vence ? diasPara(vence) : null
            return {
                prod, stock, stockPos, costo, precio, vence, dias,
                stockBodega: Math.max(0, stock - stockPos),
                presentacion: principal?.nombre_presentacion || '',
                otras: Math.max(0, presentaciones.length - 1),
                margen: precio > 0 && costo > 0 ? (precio - costoPresentacion) / precio * 100 : null,
                avisoPropio: avisos?.has(prod.id) || false,
                avisarEn: avisos?.get(prod.id) ?? AVISO_GENERAL,
                avisoEditable: avisos !== null,
                proveedores: proveedoresDe?.get(prod.id) || new Map(),
                nombre: (prod.nombre || '').toLowerCase(),
                buscable: normalizar(`${prod.nombre} ${prod.codigo_barras || ''}`),
            }
        })

        const selectCategoria = document.getElementById('filtro-categoria')
        const elegida = selectCategoria.value
        const categorias = [...new Set(filasInventario.map(f => f.prod.categoria || 'General'))].sort((a, b) => a.localeCompare(b, 'es'))
        selectCategoria.innerHTML = '<option value="">Todas las categorías</option>' + categorias.map(c => `<option>${UI.esc(c)}</option>`).join('')
        selectCategoria.value = categorias.includes(elegida) ? elegida : ''

        pintarFiltroProveedor(proveedoresDe !== null)

        pintarInventario()
    } catch (err) {
        console.error("Error cargando inventario:", err)
        countBadge.textContent = 'Error al cargar'
        tbody.innerHTML = UI.filaError(9, err.message || String(err))
    }
}

const SIN_PROVEEDOR = 'ninguno'

function pintarFiltroProveedor(disponible) {
    const select = document.getElementById('filtro-proveedor')
    const elegido = select.value
    const nombres = new Map(filasInventario.flatMap(f => [...f.proveedores]))
    const opciones = [...nombres].sort((a, b) => a[1].localeCompare(b[1], 'es'))
    select.innerHTML = '<option value="">Todos los proveedores</option>'
        + opciones.map(([id, nombre]) => `<option value="${UI.esc(id)}">${UI.esc(nombre)}</option>`).join('')
        + `<option value="${SIN_PROVEEDOR}">Sin compras registradas</option>`
    select.disabled = !disponible
    select.value = disponible && (elegido === SIN_PROVEEDOR || nombres.has(elegido)) ? elegido : ''
}

function normalizar(texto) {
    return String(texto).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

const ESTADOS = {
    bajo: f => f.stock <= f.avisarEn,
    agotado: f => f.stock <= 0,
    'por-vencer': f => f.dias !== null && f.dias >= 0 && f.dias <= DIAS_POR_VENCER,
    vencido: f => f.dias !== null && f.dias < 0,
}

function pintarInventario() {
    const tbody = document.getElementById('tabla-productos')
    const texto = normalizar(document.getElementById('filtro-texto').value.trim())
    const categoria = document.getElementById('filtro-categoria').value
    const estado = document.getElementById('filtro-estado').value
    const proveedor = document.getElementById('filtro-proveedor').value
    const filtrando = Boolean(texto || categoria || proveedor || estado)

    const filas = filasInventario.filter(f =>
        (!texto || f.buscable.includes(texto))
        && (!categoria || (f.prod.categoria || 'General') === categoria)
        && (!proveedor || (proveedor === SIN_PROVEEDOR ? f.proveedores.size === 0 : f.proveedores.has(proveedor)))
        && (!estado || ESTADOS[estado](f)))

    if (orden.campo) {
        filas.sort((a, b) => {
            const x = a[orden.campo]
            const y = b[orden.campo]
            if (x === null || y === null) return (x === null) - (y === null) // sin dato, al final
            return (typeof x === 'string' ? x.localeCompare(y, 'es') : x - y) * orden.sentido
        })
    }

    const total = filasInventario.length
    document.getElementById('total-productos-count').textContent = filtrando ? `${filas.length} de ${total} productos` : `${total} productos`
    document.getElementById('btn-limpiar-filtros').classList.toggle('hidden', !filtrando)

    pagina = Math.min(pagina, Math.max(0, Math.ceil(filas.length / POR_PAGINA) - 1))
    const desde = pagina * POR_PAGINA
    const visibles = filas.slice(desde, desde + POR_PAGINA)
    document.getElementById('paginacion').classList.toggle('hidden', filas.length <= POR_PAGINA)
    document.getElementById('pagina-rango').textContent = `${desde + 1} a ${desde + visibles.length} de ${filas.length}`
    document.getElementById('pagina-anterior').disabled = pagina === 0
    document.getElementById('pagina-siguiente').disabled = desde + POR_PAGINA >= filas.length

    if (filas.length === 0) {
        tbody.innerHTML = filtrando
            ? UI.filaVacia(9, 'Ningún producto coincide', 'Cambia la búsqueda o limpia los filtros.', 'buscar')
            : UI.filaVacia(9, 'Todavía no hay productos', 'Crea el primero con «Nuevo producto».', 'producto')
        return
    }

    tbody.innerHTML = visibles.map(filaProducto).join('')
}

function filaProducto(f) {
    const { prod } = f
    const nombre = UI.esc(prod.nombre)
    // El desglose usa la misma unidad que el total, que pasa a quintales desde 100 libras.
    const escala = /quintal/.test(formatearPeso(f.stock, prod.unidad_base)) ? 100 : 1
    const imagen = prod.imagen_url
        ? `<img src="${UI.esc(prod.imagen_url)}" alt="" loading="lazy">`
        : UI.icono('producto')
    const estado = f.stock <= 0
        ? '<span class="badge badge-danger">Agotado</span>'
        : f.stock <= f.avisarEn
        ? '<span class="badge badge-warn">Baja</span>'
        : '<span class="badge badge-ok">Disponible</span>'
    const vence = f.vence === null
        ? '<span class="text-ink-3">Sin fecha</span>'
        : `${formatearFecha(f.vence)}${f.dias < 0
            ? '<div class="text-sm font-medium text-danger">Vencido</div>'
            : f.dias <= DIAS_POR_VENCER ? `<div class="text-sm font-medium text-warn">${f.dias === 0 ? 'Vence hoy' : `En ${f.dias} día${f.dias === 1 ? '' : 's'}`}</div>` : ''}`
    const aviso = f.avisoEditable
        ? `<div><button type="button" class="btn-aviso-stock whitespace-nowrap py-0.5 text-sm text-ink-2 underline underline-offset-2 hover:text-ink" data-id="${prod.id}" title="Cambiar el aviso de existencia baja" aria-label="Avisa en ${UI.cantidad(f.avisarEn)}${prod.unidad_base === 'libra' ? ' lb' : ''}. Cambiar el aviso de ${nombre}">Avisa en ${UI.cantidad(f.avisarEn)}${prod.unidad_base === 'libra' ? ' lb' : ''}</button></div>`
        : ''
    const accion = (clase, icono, texto, extra = 'btn-ghost') =>
        `<button type="button" class="${clase} btn ${extra} btn-icon btn-sm" data-id="${prod.id}" title="${texto}" aria-label="${texto}: ${nombre}">${UI.icono(icono)}</button>`

    return `
        <tr>
            <td>
                <div class="flex min-w-52 items-center gap-3">
                    <span class="thumb">${imagen}</span>
                    <div><div class="main">${nombre}</div><div class="sub">${prod.codigo_barras ? UI.esc(prod.codigo_barras) : 'Sin código'}</div><div class="sub categoria-junto">${UI.esc(prod.categoria || 'General')}</div></div>
                </div>
            </td>
            <td class="col-categoria">${UI.esc(prod.categoria || 'General')}</td>
            <td class="num" title="${f.stock.toFixed(2)} ${UI.esc(prod.unidad_base)}">
                <div class="main">${UI.esc(formatearPeso(f.stock, prod.unidad_base).replace('.00 ', ' '))}</div>
                <div class="sub">Venta ${UI.cantidad(f.stockPos / escala)}, bodega ${UI.cantidad(f.stockBodega / escala)}</div>
            </td>
            <td class="num"><div>${UI.dinero(f.costo)}</div><div class="sub">por ${UI.esc(prod.unidad_base)}</div></td>
            <td class="num">${f.precio === null
                ? '<span class="text-warn">Sin precio</span>'
                : `<div class="main">${UI.dinero(f.precio)}</div><div class="sub">${UI.esc(f.presentacion)}${f.otras ? ` y ${f.otras} más` : ''}</div>`}</td>
            <td class="num ${f.margen !== null && f.margen < 0 ? 'font-medium text-danger' : ''}">${f.margen === null ? '<span class="text-ink-3">—</span>' : `${f.margen.toFixed(1)}%`}</td>
            <td class="whitespace-nowrap">${vence}</td>
            <td>${estado}${aviso}</td>
            <td class="acts">
                ${accion('btn-abrir-presentaciones', 'presentaciones', 'Presentaciones y precios')}${accion('btn-abrir-kardex', 'kardex', 'Lotes y movimientos')}${accion('btn-editar-producto', 'editar', 'Editar')}${accion('btn-eliminar-producto', 'eliminar', 'Eliminar', 'btn-danger-ghost')}
            </td>
        </tr>
    `
}

document.getElementById('tabla-productos').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-id]')
    const prod = btn && filasInventario.find(f => f.prod.id === btn.dataset.id)?.prod
    if (!prod) return
    if (btn.matches('.btn-abrir-presentaciones')) abrirModalPresentaciones(prod.id, prod.nombre, prod.unidad_base || '')
    else if (btn.matches('.btn-abrir-kardex')) abrirModalKardex(prod.id, prod.nombre)
    else if (btn.matches('.btn-aviso-stock')) abrirAvisoStock(prod.id)
    else if (btn.matches('.btn-editar-producto')) editarProducto(prod)
    else if (btn.matches('.btn-eliminar-producto')) eliminarProducto(prod)
})

// ----------------------------------------------------
// AVISO DE EXISTENCIA BAJA POR PRODUCTO
// ----------------------------------------------------
// No pide PIN: no cambia existencias, costos ni precios.
const modalAviso = document.getElementById('modal-aviso-stock')
let filaAviso = null

function abrirAvisoStock(productoId) {
    filaAviso = filasInventario.find(f => f.prod.id === productoId)
    const { prod, stock, avisarEn, avisoPropio } = filaAviso
    document.getElementById('aviso-stock-producto').textContent = `${prod.nombre}. Hay ${UI.cantidad(stock)} ${prod.unidad_base}.`
    document.getElementById('aviso-stock-unidad').textContent = prod.unidad_base
    document.getElementById('aviso-stock-ayuda').textContent = 'Cuenta lo que hay en venta y en bodega.'
        + (/libra|lb/i.test(prod.unidad_base) ? ' Un quintal son 100 libras.' : '')
        + (avisoPropio ? '' : ` Ahora usa el aviso general, ${AVISO_GENERAL}.`)
    document.getElementById('aviso-stock-cantidad').value = avisarEn
    const btnGeneral = document.getElementById('btn-aviso-general')
    btnGeneral.textContent = `Usar el general (${AVISO_GENERAL})`
    btnGeneral.classList.toggle('hidden', !avisoPropio)
    modalAviso.classList.remove('hidden')
}

async function guardarAviso(cantidad) {
    const fila = filaAviso
    const botones = [...modalAviso.querySelectorAll('.modal-foot button')]
    botones.forEach(b => { b.disabled = true })
    try {
        await window.ProductoComun.guardarAvisoDeStock(supabase, fila.prod.id, cantidad)
        modalAviso.classList.add('hidden')
        UI.aviso(`${fila.prod.nombre}: avisará cuando queden ${UI.cantidad(cantidad ?? AVISO_GENERAL)} ${fila.prod.unidad_base} o menos.`)
        await cargarInventario()
    } catch (err) {
        console.error('Error al guardar el aviso:', err)
        UI.aviso('No se guardó el aviso: ' + (err.message || err), 'error')
    } finally {
        botones.forEach(b => { b.disabled = false })
    }
}

document.getElementById('form-aviso-stock').addEventListener('submit', (e) => {
    e.preventDefault()
    guardarAviso(Number(document.getElementById('aviso-stock-cantidad').value))
})
document.getElementById('btn-aviso-general').addEventListener('click', () => guardarAviso(null))
modalAviso.querySelector('[data-cerrar]').addEventListener('click', () => modalAviso.classList.add('hidden'))
document.getElementById('btn-cancelar-aviso').addEventListener('click', () => modalAviso.classList.add('hidden'))

const alFiltrar = () => { pagina = 0; pintarInventario() }
document.getElementById('filtro-texto').addEventListener('input', alFiltrar)
document.getElementById('filtro-categoria').addEventListener('change', alFiltrar)
document.getElementById('filtro-proveedor').addEventListener('change', alFiltrar)
document.getElementById('filtro-estado').addEventListener('change', alFiltrar)
document.getElementById('btn-limpiar-filtros').addEventListener('click', () => {
    ['filtro-texto', 'filtro-categoria', 'filtro-proveedor', 'filtro-estado'].forEach(id => { document.getElementById(id).value = '' })
    alFiltrar()
    document.getElementById('filtro-texto').focus()
})
document.getElementById('pagina-anterior').addEventListener('click', () => { pagina--; pintarInventario(); scrollTo(0, 0) })
document.getElementById('pagina-siguiente').addEventListener('click', () => { pagina++; pintarInventario(); scrollTo(0, 0) })
document.querySelectorAll('[data-orden]').forEach(btn => btn.addEventListener('click', () => {
    const campo = btn.dataset.orden
    orden = { campo, sentido: orden.campo === campo ? -orden.sentido : 1 }
    document.querySelectorAll('[data-orden]').forEach(b => b.parentElement.setAttribute('aria-sort', b !== btn ? 'none' : orden.sentido === 1 ? 'ascending' : 'descending'))
    alFiltrar()
}))

// El Resumen enlaza aquí con un estado ya elegido (?estado=bajo).
const estadoInicial = new URLSearchParams(location.search).get('estado')
if (ESTADOS[estadoInicial]) document.getElementById('filtro-estado').value = estadoInicial

document.getElementById('btn-logout')?.addEventListener('click', async () => {
    await window.AuthGuard.cerrarSesion(supabase)
    window.location.href = 'index.html'
})

// ----------------------------------------------------
// EDITAR / ELIMINAR PRODUCTO (con PIN y motivo, ver edicion.js)
// ----------------------------------------------------
function costoDe(prod) {
    const costo = Array.isArray(prod.productos_costos) ? prod.productos_costos[0] : prod.productos_costos
    return Number(costo?.precio_costo) || 0
}

function editarProducto(prod) {
    const { abrir, campo, numero, rejilla } = window.Edicion
    const unidades = [...document.getElementById('prod-unidad').options].map(o => [o.value, o.textContent.trim()])
    if (!unidades.some(([v]) => v === prod.unidad_base)) unidades.unshift([prod.unidad_base, prod.unidad_base])

    const nombre = campo({ etiqueta: 'Nombre', valor: prod.nombre, maxlength: 150 })
    const codigo = campo({ etiqueta: 'Código de barras', valor: prod.codigo_barras, maxlength: 60 })
    const categoria = campo({ etiqueta: 'Categoría', valor: prod.categoria || 'General', autocomplete: 'off', maxlength: 60 })
    const costo = campo({ etiqueta: 'Costo por unidad base (Q)', tipo: 'number', valor: costoDe(prod).toFixed(2), min: 0, step: '0.01' })
    const unidad = campo({ etiqueta: 'Unidad base', valor: prod.unidad_base, opciones: unidades, ayuda: 'Solo cambia el nombre de la unidad; las existencias no se convierten.' })
    const iva = campo({ etiqueta: 'IVA', valor: String(prod.es_afecto_iva !== false), opciones: [['true', 'Afecto a IVA'], ['false', 'Exento de IVA']] })
    const imagen = campo({ etiqueta: 'Cambiar imagen', tipo: 'file', accept: 'image/*' })
    const selector = window.ProductoComun.crearSelectorCategoria(categoria.input, supabase)
    selector.recargar()
    const todos = [nombre, codigo, categoria, costo, unidad, iva, imagen]

    abrir({
        titulo: 'Editar producto',
        resumen: `${prod.nombre}. El precio de venta se cambia en Presentaciones y las existencias en Kardex, Ajuste.`,
        cuerpo: rejilla(...todos.map(c => c.el)),
        faltantes: () => [
            ...(nombre.input.value.trim() ? [] : [{ texto: 'Escribir el nombre del producto', campo: nombre.input }]),
            ...(categoria.input.value.trim() ? [] : [{ texto: 'Elegir la categoría', campo: categoria.input }]),
            ...(numero(costo.input) === null ? [{ texto: 'Escribir un costo válido (0 o más)', campo: costo.input }] : []),
            ...(todos.some(c => c.cambio()) ? [] : [{ texto: 'Cambiar al menos un dato del producto', campo: nombre.input }]),
        ],
        guardar: async ({ pin, motivo }) => {
            const cambios = {}
            if (nombre.cambio()) cambios.nombre = nombre.input.value.trim()
            if (codigo.cambio()) cambios.codigo_barras = codigo.input.value.trim()
            if (categoria.cambio()) cambios.categoria = selector.valor()
            if (costo.cambio()) cambios.precio_costo = numero(costo.input)
            if (unidad.cambio()) cambios.unidad_base = unidad.input.value
            if (iva.cambio()) cambios.es_afecto_iva = iva.input.value === 'true'
            if (imagen.cambio()) cambios.imagen_url = await window.ProductoComun.subirImagenProducto(supabase, imagen.input.files[0])
            return supabase.rpc('editar_producto', { p_producto_id: prod.id, p_cambios: cambios, p_pin: pin, p_motivo: motivo })
        },
        alGuardar: cargarInventario
    })
}

function eliminarProducto(prod) {
    const stock = Number(prod.stock_base) || 0
    window.Edicion.abrir({
        titulo: 'Eliminar producto',
        resumen: `"${prod.nombre}" dejará de aparecer en inventario, compras y ventas. `
            + (stock > 0 ? `Las ${formatearPeso(stock, prod.unidad_base)} en existencia saldrán del inventario con este motivo. ` : '')
            + 'Sus ventas, compras y Kardex se conservan.',
        textoGuardar: 'Eliminar producto',
        peligro: true,
        guardar: ({ pin, motivo }) => supabase.rpc('eliminar_producto', { p_producto_id: prod.id, p_pin: pin, p_motivo: motivo }),
        alGuardar: cargarInventario
    })
}

// ----------------------------------------------------
// LÓGICA DEL MODAL DE PRESENTACIONES
// ----------------------------------------------------
let productoSeleccionadoId = null
let productoUnidadBase = ''  // Unidad base del producto activo en el modal de presentaciones
let presentacionesCambiaron = false
const modalPres = document.getElementById('modal-presentaciones')
const btnCerrarPres = document.getElementById('btn-cerrar-modal-pres')
const btnCerrarPresX = document.getElementById('btn-cerrar-modal-pres-x')
const presProductoNombre = document.getElementById('pres-producto-nombre')
const formPresentacion = document.getElementById('form-presentacion')
const tablaPresentaciones = document.getElementById('tabla-presentaciones')

// ---  abrirModalPresentaciones  ---
// Recibe la unidad base del producto para mostrarla en el modal y guiar el factor de conversión
function abrirModalPresentaciones(id, nombre, unidadBase) {
    productoSeleccionadoId = id
    productoUnidadBase = (unidadBase || '').trim()

    // Nombre del producto
    presProductoNombre.textContent = nombre

    // Badge unidad base
    const badge = document.getElementById('pres-unidad-base-badge')
    const badgeTexto = document.getElementById('pres-unidad-base-texto')
    if (badge && badgeTexto) {
        if (productoUnidadBase) {
            badgeTexto.textContent = productoUnidadBase
            badge.classList.remove('hidden')
        } else {
            badge.classList.add('hidden')
        }
    }

    // Label y hint del campo Factor de Conversión
    const labelFactor = document.getElementById('label-pres-factor')
    const hintFactor = document.getElementById('pres-factor-hint')
    if (labelFactor) {
        labelFactor.textContent = productoUnidadBase
            ? `¿Cuántas ${productoUnidadBase} contiene?`
            : 'Factor de conversión'
    }
    if (hintFactor) {
        if (productoUnidadBase) {
            hintFactor.textContent = `Ejemplo: un quintal con unidad base libra tiene factor 100. Si la presentación es 1 ${productoUnidadBase}, escribe 1.`
            hintFactor.classList.remove('hidden')
        } else {
            hintFactor.classList.add('hidden')
        }
    }

    modalPres.classList.remove('hidden')
    cargarPresentaciones(id)
}

function cerrarModalPresentaciones() {
    modalPres.classList.add('hidden')
    productoSeleccionadoId = null
    formPresentacion.reset()
    // La tabla muestra precio y margen: se actualiza si algo cambió.
    if (presentacionesCambiaron) cargarInventario()
    presentacionesCambiaron = false
}

btnCerrarPres?.addEventListener('click', cerrarModalPresentaciones)
btnCerrarPresX?.addEventListener('click', cerrarModalPresentaciones)

modalPres?.addEventListener('click', (e) => {
    if (e.target === modalPres) cerrarModalPresentaciones()
})

// ----------------------------------------------------
// LÓGICA DEL MODAL DE LOTES Y KARDEX
// ----------------------------------------------------
const modalKardex = document.getElementById('modal-kardex')
const btnCerrarKardex = document.getElementById('btn-cerrar-modal-kardex')
const btnCerrarKardexX = document.getElementById('btn-cerrar-modal-kardex-x')
const kardexProductoNombre = document.getElementById('kardex-producto-nombre')
const tablaLotesProducto = document.getElementById('tabla-lotes-producto')
const tablaMovimientosKardex = document.getElementById('tabla-movimientos-kardex')

async function abrirModalKardex(id, nombre) {
    kardexProductoNombre.textContent = nombre
    modalKardex.classList.remove('hidden')
    await Promise.all([
        cargarLotesDeProducto(id),
        cargarKardexDeProducto(id)
    ])
}

function cerrarModalKardex() {
    modalKardex.classList.add('hidden')
}

btnCerrarKardex?.addEventListener('click', cerrarModalKardex)
btnCerrarKardexX?.addEventListener('click', cerrarModalKardex)

modalKardex?.addEventListener('click', (e) => {
    if (e.target === modalKardex) cerrarModalKardex()
})

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if (!modalPres.classList.contains('hidden')) cerrarModalPresentaciones()
        if (!modalKardex.classList.contains('hidden')) cerrarModalKardex()
    }
})

// Cargar Lotes del Producto
async function cargarLotesDeProducto(productoId) {
    tablaLotesProducto.innerHTML = UI.filasCarga(5, 2)

    try {
        const { data: lotes, error } = await supabase
            .from('lotes')
            .select('*')
            .eq('producto_id', productoId)
            .order('fecha_vencimiento', { ascending: true })

        if (error) throw error

        tablaLotesProducto.innerHTML = ''

        if (!lotes || lotes.length === 0) {
            tablaLotesProducto.innerHTML = UI.filaVacia(5, 'Este producto no tiene lotes', '', 'producto')
            return
        }

        let lotesHtml = ''

        lotes.forEach(lote => {
            // Se vende hasta el último día: el que vence hoy todavía no está vencido.
            const esVencido = Boolean(lote.fecha_vencimiento) && diasPara(lote.fecha_vencimiento) < 0
            const badgeEstado = esVencido
                ? '<span class="badge badge-danger">Vencido</span>'
                : Number(lote.stock_actual) > 0
                ? '<span class="badge badge-ok">Activo</span>'
                : '<span class="badge badge-neutral">Agotado</span>'

            lotesHtml += `
                <tr>
                    <td class="main">${UI.esc(lote.numero_lote)}</td>
                    <td>${formatearFecha(lote.fecha_vencimiento)}</td>
                    <td class="num">${UI.cantidad(lote.stock_inicial)}</td>
                    <td class="num main">${UI.cantidad(lote.stock_actual)}</td>
                    <td>${badgeEstado}</td>
                </tr>
            `
        })
        tablaLotesProducto.innerHTML = lotesHtml
    } catch (err) {
        console.error("Error al cargar lotes:", err)
        tablaLotesProducto.innerHTML = UI.filaError(5, err.message)
    }
}

const TIPOS_KARDEX = {
    ENTRADA_COMPRA: ['+', 'Entrada por compra'],
    AJUSTE_ENTRADA: ['+', 'Ajuste de entrada'],
    AJUSTE_POSITIVO: ['+', 'Ajuste de entrada'],
    TRASLADO_ENTRADA: ['+', 'Traslado, entrada'],
    SALIDA_VENTA: ['-', 'Salida por venta'],
    TRASLADO_SALIDA: ['-', 'Traslado, salida'],
    AJUSTE_SALIDA: ['-', 'Ajuste de salida'],
    AJUSTE_NEGATIVO: ['-', 'Ajuste de salida'],
    MERMA_VENCIDO: ['-', 'Merma o vencido'],
    EDICION: ['', 'Edición'],
}

// Cargar Historial Kardex
async function cargarKardexDeProducto(productoId) {
    tablaMovimientosKardex.innerHTML = UI.filasCarga(4, 3)

    try {
        const { data: movs, error } = await supabase
            .from('movimientos_inventario')
            .select(`
                *,
                lotes (
                    numero_lote
                )
            `)
            .eq('producto_id', productoId)
            .order('created_at', { ascending: false })

        if (error) throw error

        tablaMovimientosKardex.innerHTML = ''

        if (!movs || movs.length === 0) {
            tablaMovimientosKardex.innerHTML = UI.filaVacia(4, 'Sin movimientos registrados', '', 'kardex')
            return
        }

        let movsHtml = ''
        movs.forEach(m => {
            const fechaStr = new Date(m.created_at).toLocaleString('es-GT', { dateStyle: 'short', timeStyle: 'short' })
            const [signo, etiqueta] = TIPOS_KARDEX[m.tipo_movimiento] || ['', m.tipo_movimiento]
            const color = signo === '+' ? 'text-ok' : signo === '-' ? 'text-danger' : 'text-ink-3'
            const numLote = m.lotes?.numero_lote || '--'

            movsHtml += `
                <tr>
                    <td class="whitespace-nowrap">${fechaStr}</td>
                    <td><span class="main">${UI.esc(etiqueta)}</span>${m.observaciones ? `<div class="sub">${UI.esc(m.observaciones)}</div>` : ''}</td>
                    <td class="whitespace-nowrap">${UI.esc(numLote)}</td>
                    <td class="num font-medium ${color}">${signo}${m.cantidad}</td>
                </tr>
            `
        })
        tablaMovimientosKardex.innerHTML = movsHtml
    } catch (err) {
        console.error("Error al cargar Kardex:", err)
        tablaMovimientosKardex.innerHTML = UI.filaError(4, err.message)
    }
}

// Cargar presentaciones de un producto
async function cargarPresentaciones(productoId) {
    tablaPresentaciones.innerHTML = UI.filasCarga(4, 2)

    const { data, error } = await supabase
        .from('presentaciones')
        .select('*')
        .eq('producto_id', productoId)
        .order('created_at', { ascending: true })
    const presentaciones = (data || []).filter(p => p.usable_en_venta !== false)

    if (error) {
        console.error("Error al cargar presentaciones:", error)
        tablaPresentaciones.innerHTML = UI.filaError(4, error.message)
        return
    }

    tablaPresentaciones.innerHTML = ''

    if (!presentaciones || presentaciones.length === 0) {
        tablaPresentaciones.innerHTML = UI.filaVacia(4, 'No hay presentaciones', 'Agrega una abajo para poder vender este producto.', 'presentaciones')
        return
    }

    let presentacionesHtml = ''
    presentaciones.forEach(pres => {
        const precioNum = Number(pres.precio_venta) || 0
        const precioFormateado = precioNum.toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

        presentacionesHtml += `
            <tr>
                <td class="main">${UI.esc(pres.nombre_presentacion)}</td>
                <td class="num">${pres.factor_conversion}</td>
                <td class="num main">Q${precioFormateado}</td>
                <td class="acts">
                    <button type="button" class="btn-editar-pres btn btn-ghost btn-icon btn-sm" data-id="${pres.id}" title="Editar" aria-label="Editar ${UI.esc(pres.nombre_presentacion)}">${UI.icono('editar')}</button>
                    <button type="button" class="btn-eliminar-pres btn btn-danger-ghost btn-icon btn-sm" data-id="${pres.id}" title="Eliminar" aria-label="Eliminar ${UI.esc(pres.nombre_presentacion)}">${UI.icono('eliminar')}</button>
                </td>
            </tr>
        `
    })

    tablaPresentaciones.innerHTML = presentacionesHtml

    tablaPresentaciones.querySelectorAll('.btn-eliminar-pres').forEach(btn => {
        btn.addEventListener('click', () => eliminarPresentacion(presentaciones.find(p => p.id === btn.getAttribute('data-id')), presentaciones.length))
    })
    tablaPresentaciones.querySelectorAll('.btn-editar-pres').forEach(btn => {
        btn.addEventListener('click', () => editarPresentacion(presentaciones.find(p => p.id === btn.getAttribute('data-id'))))
    })
}

// Guardar nueva presentación
formPresentacion?.addEventListener('submit', async (e) => {
    e.preventDefault()
    if (!productoSeleccionadoId) return

    const btnGuardarPres = document.getElementById('btn-guardar-pres')
    const textoOrig = btnGuardarPres.textContent
    btnGuardarPres.textContent = 'Guardando...'
    btnGuardarPres.disabled = true

    const nombrePresentacion = document.getElementById('pres-nombre').value.trim()

    // --- REGLA DE FACTOR ---
    // Si el nombre de presentación coincide (ignorando mayúsculas) con la unidad base del producto,
    // forzar factor = 1 para evitar errores de configuración (ej. crear "Libra" con factor 100).
    const esUnidadBase = productoUnidadBase &&
        nombrePresentacion.toLowerCase() === productoUnidadBase.toLowerCase()
    const factorConversion = esUnidadBase
        ? 1
        : (parseFloat(document.getElementById('pres-factor').value) || 1)
    const precioVenta = parseFloat(document.getElementById('pres-precio').value) || 0

    try {
        const { error } = await supabase
            .from('presentaciones')
            .insert([{
                producto_id: productoSeleccionadoId,
                nombre_presentacion: nombrePresentacion,
                factor_conversion: factorConversion,
                precio_venta: precioVenta
            }])

        if (error) throw error

        presentacionesCambiaron = true
        formPresentacion.reset()
        await cargarPresentaciones(productoSeleccionadoId)
    } catch (err) {
        console.error("Error guardando presentación:", err)
        alert("Error al agregar la presentación: " + (err.message || err))
    } finally {
        btnGuardarPres.textContent = textoOrig
        btnGuardarPres.disabled = false
    }
})

function editarPresentacion(pres) {
    const { abrir, campo, numero, rejilla } = window.Edicion
    const productoId = productoSeleccionadoId
    const nombre = campo({ etiqueta: 'Nombre de la presentación', valor: pres.nombre_presentacion, maxlength: 100 })
    const factor = campo({ etiqueta: `Factor (¿cuántas ${productoUnidadBase || 'unidades base'} contiene?)`, tipo: 'number', valor: Number(pres.factor_conversion), min: 0, step: 'any' })
    const precio = campo({ etiqueta: 'Precio de venta (Q)', tipo: 'number', valor: Number(pres.precio_venta).toFixed(2), min: 0, step: '0.01' })
    const todos = [nombre, precio, factor]

    abrir({
        titulo: 'Editar presentación',
        resumen: `${presProductoNombre.textContent}: ${pres.nombre_presentacion}`,
        cuerpo: rejilla(...todos.map(c => c.el)),
        faltantes: () => [
            ...(nombre.input.value.trim() ? [] : [{ texto: 'Escribir el nombre de la presentación', campo: nombre.input }]),
            ...(numero(precio.input) === null ? [{ texto: 'Escribir un precio válido (0 o más)', campo: precio.input }] : []),
            ...(numero(factor.input) ? [] : [{ texto: 'Escribir un factor mayor a 0', campo: factor.input }]),
            ...(todos.some(c => c.cambio()) ? [] : [{ texto: 'Cambiar al menos un dato de la presentación', campo: nombre.input }]),
        ],
        guardar: ({ pin, motivo }) => {
            const cambios = {}
            if (nombre.cambio()) cambios.nombre = nombre.input.value.trim()
            if (precio.cambio()) cambios.precio = numero(precio.input)
            if (factor.cambio()) cambios.factor = numero(factor.input)
            return supabase.rpc('editar_presentacion', { p_presentacion_id: pres.id, p_cambios: cambios, p_pin: pin, p_motivo: motivo })
        },
        alGuardar: () => { presentacionesCambiaron = true; return cargarPresentaciones(productoId) }
    })
}

// Se da de baja, no se borra: con ventas registradas la base no permite
// borrarla, y sin ellas asegurarPresentacionesDefecto() la volvía a crear.
function eliminarPresentacion(pres, cuantas) {
    const productoId = productoSeleccionadoId
    window.Edicion.abrir({
        titulo: 'Eliminar presentación',
        resumen: `"${pres.nombre_presentacion}" dejará de venderse.`
            + (cuantas === 1 ? ' Es la única: el producto no aparecerá en ventas hasta que agregues otra.' : ''),
        textoGuardar: 'Eliminar presentación',
        peligro: true,
        guardar: ({ pin, motivo }) => supabase.rpc('eliminar_presentacion', { p_presentacion_id: pres.id, p_pin: pin, p_motivo: motivo }),
        alGuardar: () => { presentacionesCambiaron = true; return cargarPresentaciones(productoId) }
    })
}

// ----------------------------------------------------
// CALCULADORA DE MARGEN EN TIEMPO REAL
// ----------------------------------------------------
const inputCosto = document.getElementById('prod-costo')
const inputMargenPct = document.getElementById('prod-margen-pct')
const inputPrecioVenta = document.getElementById('prod-precio-venta')
const badgeMargen = document.getElementById('preview-margen-badge')

function actualizarCalculadoraMargen(origen = 'costo') {
    if (!inputCosto || !inputPrecioVenta || !badgeMargen) return
    const costo = parseFloat(inputCosto.value) || 0
    let margenPct = parseFloat(inputMargenPct?.value) || 0
    let precioVenta = parseFloat(inputPrecioVenta.value) || 0

    if (origen === 'costo' || origen === 'margen') {
        if (costo > 0) {
            precioVenta = costo * (1 + (margenPct / 100))
            inputPrecioVenta.value = precioVenta.toFixed(2)
        }
    } else if (origen === 'precio') {
        if (costo > 0 && precioVenta >= costo) {
            margenPct = ((precioVenta - costo) / costo) * 100
            if (inputMargenPct) inputMargenPct.value = margenPct.toFixed(1)
        }
    }

    const margenQ = precioVenta - costo
    const margenRealPct = precioVenta > 0 ? ((margenQ / precioVenta) * 100) : 0
    badgeMargen.textContent = `Margen: Q${margenQ.toFixed(2)} (${margenRealPct.toFixed(1)}% de venta)`
}

inputCosto?.addEventListener('input', () => actualizarCalculadoraMargen('costo'))
inputMargenPct?.addEventListener('input', () => actualizarCalculadoraMargen('margen'))
inputPrecioVenta?.addEventListener('input', () => actualizarCalculadoraMargen('precio'))

// ----------------------------------------------------
// GESTIÓN DE TRASLADOS ENTRE UBICACIONES
// ----------------------------------------------------
const modalTraslado = document.getElementById('modal-traslado')
const modalHistorial = document.getElementById('modal-historial-traslados')
const btnAbrirTraslado = document.getElementById('btn-abrir-traslado')
const btnVerHistorial = document.getElementById('btn-ver-historial-traslados')

const selectOrigen = document.getElementById('traslado-origen')
const selectDestino = document.getElementById('traslado-destino')
const selectProductoTraslado = document.getElementById('traslado-producto')
const selectLoteTraslado = document.getElementById('traslado-lote')
const inputCantTraslado = document.getElementById('traslado-cantidad')
const selectPresTraslado = document.getElementById('traslado-presentacion')
const previewBaseTraslado = document.getElementById('preview-traslado-base')
const formTraslado = document.getElementById('form-traslado')
const tablaHistorialTraslados = document.getElementById('tabla-historial-traslados')

function abrirModalTraslado() {
    if (modalTraslado) {
        modalTraslado.classList.remove('hidden')
        modalTraslado.classList.add('flex')
        cargarProductosTraslado()
    }
}

function cerrarModalTraslado() {
    if (modalTraslado) {
        modalTraslado.classList.add('hidden')
        modalTraslado.classList.remove('flex')
    }
}

function abrirModalHistorial() {
    if (modalHistorial) {
        modalHistorial.classList.remove('hidden')
        modalHistorial.classList.add('flex')
        cargarHistorialTraslados()
    }
}

function cerrarModalHistorial() {
    if (modalHistorial) {
        modalHistorial.classList.add('hidden')
        modalHistorial.classList.remove('flex')
    }
}

btnAbrirTraslado?.addEventListener('click', abrirModalTraslado)
btnVerHistorial?.addEventListener('click', abrirModalHistorial)

document.getElementById('btn-cerrar-modal-traslado')?.addEventListener('click', cerrarModalTraslado)
document.getElementById('btn-cerrar-modal-traslado-x')?.addEventListener('click', cerrarModalTraslado)
document.getElementById('btn-cerrar-modal-historial')?.addEventListener('click', cerrarModalHistorial)
document.getElementById('btn-cerrar-modal-historial-x')?.addEventListener('click', cerrarModalHistorial)

let productosTrasladoCache = []
let lotesOrigenCache = []

async function cargarProductosTraslado() {
    if (!selectProductoTraslado) return
    selectProductoTraslado.innerHTML = '<option value="">Cargando productos...</option>'

    const { data, error } = await window.Conexion.leerTodo(() => supabase
        .from('productos')
        .select('*')
        .order('nombre', { ascending: true })
        .order('id'))

    if (error) {
        console.error("Error al cargar productos para traslado:", error)
        return
    }

    productosTrasladoCache = (data || []).filter(p => p.activo !== false)
    let optionsHtml = '<option value="">Elige un producto</option>'
    productosTrasladoCache.forEach(p => {
        optionsHtml += `<option value="${p.id}">${UI.esc(p.nombre)} (${UI.esc(p.unidad_base)})</option>`
    })
    selectProductoTraslado.innerHTML = optionsHtml
}

selectProductoTraslado?.addEventListener('change', async (e) => {
    const prodId = e.target.value
    if (!prodId) return

    const { data: presentaciones } = await supabase
        .from('presentaciones')
        .select('*')
        .eq('producto_id', prodId)

    if (selectPresTraslado) {
        const prodObj = productosTrasladoCache.find(p => p.id === prodId)
        let optionsHtml = `<option value="1">Unidad base (${UI.esc(prodObj?.unidad_base || 'unidad')})</option>`
        if (presentaciones) {
            presentaciones.filter(pres => pres.usable_en_venta !== false).forEach(pres => {
                optionsHtml += `<option value="${pres.factor_conversion}">${UI.esc(pres.nombre_presentacion)} (x${pres.factor_conversion})</option>`
            })
        }
        selectPresTraslado.innerHTML = optionsHtml
    }

    cargarLotesOrigen(prodId)
})

selectOrigen?.addEventListener('change', () => {
    const prodId = selectProductoTraslado?.value
    if (prodId) cargarLotesOrigen(prodId)
})

async function cargarLotesOrigen(productoId) {
    if (!selectLoteTraslado) return

    // Normalizar origenId: si el select está vacío, usar Bodega Central por defecto
    const origenIdRaw = selectOrigen?.value?.trim() || ''
    const UUID_BODEGA  = '11111111-1111-1111-1111-111111111111'
    const origenId     = origenIdRaw || UUID_BODEGA

    console.log('[Traslado] cargarLotesOrigen →', { productoId, origenId, origenRaw: origenIdRaw })

    selectLoteTraslado.innerHTML = '<option value="">Cargando lotes disponibles...</option>'

    // ── PASO 1: Consultar vista calculada de stock por lote y ubicación ──────────
    const { data: lotesVista, error: errorVista } = await supabase
        .from('v_stock_lotes_ubicacion')
        .select('*')
        .eq('producto_id', productoId)
        .eq('ubicacion_id', origenId)
        .gt('stock_actual', 0)
        .order('fecha_vencimiento', { ascending: true })

    console.log('[Traslado] v_stock_lotes_ubicacion →', { lotesVista, errorVista })

    lotesOrigenCache = lotesVista || []

    // ── PASO 2: Fallback — consultar tabla lotes directamente si la vista no da ──
    // Se activa para CUALQUIER origen (no solo Bodega Central) porque un lote
    // recién creado sin movimientos de compra no aparece en la vista.
    if (lotesOrigenCache.length === 0) {
        const { data: lotesDirectos, error: errorDirectos } = await supabase
            .from('lotes')
            .select('*')
            .eq('producto_id', productoId)
            .gt('stock_actual', 0)
            .order('fecha_vencimiento', { ascending: true })

        console.log('[Traslado] fallback lotes directos →', { lotesDirectos, errorDirectos })

        if (lotesDirectos && lotesDirectos.length > 0) {
            lotesOrigenCache = lotesDirectos.map(l => ({
                lote_id:           l.id,
                numero_lote:       l.numero_lote,
                stock_actual:      l.stock_actual,
                fecha_vencimiento: l.fecha_vencimiento
            }))
        }
    }

    // ── PASO 3: Último recurso — lote "General/Inicial" desde stock_base del producto ──
    // Aplica cuando el producto tiene stock en la tabla productos pero ningún lote
    // registrado en movimientos_inventario ni en lotes (inventario inicial sin lote formal).
    if (lotesOrigenCache.length === 0) {
        const { data: prodData } = await supabase
            .from('productos')
            .select('stock_base, nombre')
            .eq('id', productoId)
            .single()

        console.log('[Traslado] fallback stock_base del producto →', prodData)

        if (prodData && Number(prodData.stock_base) > 0) {
            // Generar lote virtual para permitir el traslado
            lotesOrigenCache = [{
                lote_id:           null,          // la RPC de traslado debe manejarlo
                numero_lote:       'LOTE-GENERAL',
                stock_actual:      Number(prodData.stock_base),
                fecha_vencimiento: null
            }]
            console.warn('[Traslado] Se usó Lote General porque el producto tiene stock_base pero no lotes registrados. Considera registrar la compra inicial en módulo de Compras.')
        }
    }

    // ── PASO 4: Renderizar opciones ───────────────────────────────────────────────
    selectLoteTraslado.innerHTML = ''

    if (lotesOrigenCache.length === 0) {
        selectLoteTraslado.innerHTML = '<option value="">Sin lotes con stock en esta ubicaci\u00f3n</option>'
        console.warn('[Traslado] No se encontr\u00f3 stock para:', { productoId, origenId })
        return
    }

    lotesOrigenCache.forEach(l => {
        const vence = l.fecha_vencimiento
            ? formatearFecha(l.fecha_vencimiento)
            : 'Sin vencimiento'
        const stockFmt = Number(l.stock_actual).toFixed(2)

        // Lote General (fallback): value expl\u00edcito no vac\u00edo para superar validaci\u00f3n HTML5 required
        const esGeneral  = l.lote_id === null
        const optionValue = esGeneral ? 'LOTE_GENERAL' : l.lote_id
        const labelExtra  = esGeneral ? ' (sin lote registrado)' : ''

        const opt = document.createElement('option')
        opt.value       = optionValue
        opt.textContent = `${l.numero_lote}${labelExtra} | Disp: ${stockFmt} | Vence: ${vence}`
        if (esGeneral) opt.selected = true   // preseleccionar el \u00fanico lote disponible
        selectLoteTraslado.appendChild(opt)
    })

    // Disparar change para sincronizar c\u00e1lculos y validaciones dependientes del select
    selectLoteTraslado.dispatchEvent(new Event('change'))

    console.log('[Traslado] Lotes cargados en select:', lotesOrigenCache)
}

function calcularBaseTraslado() {
    if (!inputCantTraslado || !selectPresTraslado || !previewBaseTraslado) return
    const cant = parseFloat(inputCantTraslado.value) || 0
    const factor = parseFloat(selectPresTraslado.value) || 1
    const totalBase = cant * factor
    const prodObj = productosTrasladoCache.find(p => p.id === selectProductoTraslado?.value)
    const unidadText = prodObj?.unidad_base || 'unidad'
    previewBaseTraslado.textContent = `${totalBase.toFixed(2)} ${unidadText}`
}

inputCantTraslado?.addEventListener('input', calcularBaseTraslado)
selectPresTraslado?.addEventListener('change', calcularBaseTraslado)

formTraslado?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const origenId  = selectOrigen.value
    const destinoId = selectDestino.value
    const prodId    = selectProductoTraslado.value
    const cant      = parseFloat(inputCantTraslado.value) || 0
    const factor    = parseFloat(selectPresTraslado.value) || 1

    // Normalizar loteId: 'LOTE_GENERAL' es un sentinel del fallback → pasar null a la RPC
    // (Postgres/Supabase rechazar\u00eda el string 'LOTE_GENERAL' como UUID)
    const loteIdRaw = selectLoteTraslado.value
    const loteId    = (loteIdRaw === '' || loteIdRaw === 'LOTE_GENERAL') ? null : loteIdRaw
    console.log('[Traslado] submit →', { origenId, destinoId, prodId, loteIdRaw, loteId, cant, factor })

    if (origenId === destinoId) {
        UI.aviso("El origen y el destino deben ser distintos.", "error")
        return
    }

    const cantidadBaseTotal = Math.round((cant * factor) * 1000) / 1000

    if (cantidadBaseTotal <= 0) {
        UI.aviso("Escribe una cantidad mayor a 0.", "error")
        return
    }

    // Evita registrar dos veces el mismo traslado con un doble clic.
    const btnTrasladar = document.getElementById('btn-ejecutar-traslado')
    btnTrasladar.disabled = true
    try {
        const { data: { session } } = await supabase.auth.getSession()

        const { data: trasladoId, error } = await supabase.rpc('realizar_traslado_inventario', {
            p_producto_id: prodId,
            p_lote_id: loteId,
            p_ubicacion_origen_id: origenId,
            p_ubicacion_destino_id: destinoId,
            p_cantidad_base: cantidadBaseTotal,
            p_usuario_id: session?.user?.id || null
        })

        if (error) throw error

        UI.aviso("Traslado completado.")
        cerrarModalTraslado()
        cargarInventario()
    } catch (err) {
        console.error("Error al ejecutar traslado:", err)
        alert(window.Conexion.esFalloDeRed(err) ? window.Conexion.avisoSinRespuesta('el traslado') : "Error al ejecutar traslado: " + (err.message || err))
    } finally {
        btnTrasladar.disabled = false
    }
})

// Los más recientes: sus destinos se buscan por id y con más no cabrían en la
// dirección de la consulta. Los anteriores están en el Kardex.
const MAX_TRASLADOS = 150

async function cargarHistorialTraslados() {
    if (!tablaHistorialTraslados) return
    tablaHistorialTraslados.innerHTML = UI.filasCarga(7)

    const { data: traslados, error } = await supabase
        .from('movimientos_inventario')
        .select(`
            *,
            productos (nombre, unidad_base),
            lotes (numero_lote),
            ubicaciones (nombre)
        `)
        .eq('tipo_movimiento', 'TRASLADO_SALIDA')
        .order('created_at', { ascending: false })
        .limit(MAX_TRASLADOS)

    if (error) {
        console.error("Error al cargar historial de traslados:", error)
        tablaHistorialTraslados.innerHTML = UI.filaError(7, error.message)
        return
    }

    tablaHistorialTraslados.innerHTML = ''

    if (!traslados || traslados.length === 0) {
        tablaHistorialTraslados.innerHTML = UI.filaVacia(7, 'Sin traslados todavía', 'Los que hagas entre Bodega Central y Área de Venta aparecerán aquí.', 'traslado')
        return
    }

    const trasladoIds = traslados.map(t => t.traslado_id).filter(Boolean)
    const { data: entradasDestino } = await supabase
        .from('movimientos_inventario')
        .select('traslado_id, ubicaciones(nombre)')
        .eq('tipo_movimiento', 'TRASLADO_ENTRADA')
        .in('traslado_id', trasladoIds)

    const destinoMap = {}
    if (entradasDestino) {
        entradasDestino.forEach(e => {
            destinoMap[e.traslado_id] = e.ubicaciones?.nombre || 'Destino'
        })
    }

    let trasladosHtml = ''
    traslados.forEach(t => {
        const fechaStr = new Date(t.created_at).toLocaleString('es-GT', { dateStyle: 'short', timeStyle: 'short' })
        const origenNombre = t.ubicaciones?.nombre || 'Bodega Central'
        const destinoNombre = destinoMap[t.traslado_id] || 'Área de Venta'
        const cantFmt = Number(t.cantidad).toFixed(2)

        trasladosHtml += `
            <tr>
                <td class="whitespace-nowrap">${fechaStr}</td>
                <td class="main">${UI.esc(t.productos?.nombre || '--')}</td>
                <td>${UI.esc(t.lotes?.numero_lote || '--')}</td>
                <td>${UI.esc(origenNombre)}</td>
                <td>${UI.esc(destinoNombre)}</td>
                <td class="num main">${cantFmt} <span class="sub">${UI.esc(t.productos?.unidad_base || '')}</span></td>
                <td>Administración</td>
            </tr>
        `
    })
    tablaHistorialTraslados.innerHTML = trasladosHtml
}

validarAcceso()